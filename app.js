"use strict";

(() => {
  const audio = document.querySelector("#audio-player");
  audio.preload = "auto";
  const canvas = document.querySelector("#visualizer");
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });
  const fileInput = document.querySelector("#file-input");
  const playButton = document.querySelector("#play-toggle");
  const seekBar = document.querySelector("#seek-bar");
  const volumeBar = document.querySelector("#volume-bar");
  const trackList = document.querySelector("#track-list");
  const loopButton = document.querySelector("#loop-toggle");
  const queueButton = document.querySelector("#queue-toggle");
  const closeQueueButton = document.querySelector("#close-queue-panel");
  const dropZone = document.querySelector("#drop-zone");
  const appShell = document.querySelector(".app-shell");
  const toast = document.querySelector("#toast");
  const roomInputButton = document.querySelector("#room-input");
  const systemInputButton = document.querySelector("#system-input");
  const fullscreenButton = document.querySelector("#fullscreen-toggle");

  const tracks = [];
  let loopMode = "off";
  let queueVisible = !document.body.classList.contains("visualizer-mode")
    && !window.matchMedia("(max-width: 760px)").matches;
  const state = {
    currentIndex: -1,
    audioContext: null,
    analyser: null,
    liveInputAnalyser: null,
    liveInputStream: null,
    liveInputSource: null,
    liveInputSilenceGain: null,
    liveInputMode: null,
    liveInputPending: false,
    spectrumData: null,
    previousSpectrum: null,
    audioBands: { bass: 0, bassMotion: 0, mids: 0, highs: 0, rhythm: 0 },
    lastBeatSampleAt: 0,
    beatFluxFloor: 0,
    lastVisualBeatAt: 0,
    touchX: 0,
    touchY: 0,
    touchStartedAt: 0,
    tiltX: 0,
    tiltY: 0,
    tiltBaseline: null,
    tiltListening: false,
    objectUrls: new Set(),
    toastTimer: null,
    animationFrame: 0,
    orbRenderer: null,
  };

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const audioExtensions = new Set([
    "mp3", "wav", "wave", "flac", "m4a", "mp4", "aac", "ogg", "oga", "opus", "weba",
    "aif", "aiff", "aifc", "caf", "wma", "ape", "alac", "amr", "3gp", "ac3", "dts",
    "mid", "midi", "mka", "mpc", "wv", "tta", "tak", "au", "snd", "voc", "ra", "rm",
  ]);

  function getFileExtension(file) {
    const match = file.name.match(/\.([^.]+)$/);
    return match ? match[1].toLowerCase() : "";
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const minutes = Math.floor(seconds / 60);
    const remainder = Math.floor(seconds % 60);
    return `${minutes}:${String(remainder).padStart(2, "0")}`;
  }

  function showToast(message, isError = false) {
    window.clearTimeout(state.toastTimer);
    toast.textContent = message;
    toast.classList.toggle("error", isError);
    toast.classList.add("visible");
    state.toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
  }

  function updateFullscreenButton() {
    const isFullscreen = document.fullscreenElement === appShell;
    const label = isFullscreen ? "Exit fullscreen" : "Enter fullscreen";
    fullscreenButton.setAttribute("aria-label", label);
    fullscreenButton.title = label;
    fullscreenButton.setAttribute("aria-pressed", String(isFullscreen));
  }

  function updateLoopButton() {
    const labels = {
      off: "Loop off",
      track: "Loop current track",
      queue: "Loop queue",
    };
    loopButton.setAttribute("aria-label", labels[loopMode]);
    loopButton.title = labels[loopMode];
    loopButton.setAttribute("aria-pressed", String(loopMode !== "off"));
    loopButton.dataset.mode = loopMode;
  }

  function updateQueueVisibility() {
    document.body.classList.toggle("queue-open", queueVisible);
    document.body.classList.toggle("queue-hidden", !queueVisible);
    queueButton.setAttribute("aria-expanded", String(queueVisible));
    const label = queueVisible ? "Hide queue" : "Show queue";
    queueButton.setAttribute("aria-label", label);
    queueButton.title = label;
  }

  async function toggleVisualizerFullscreen() {
    try {
      if (document.fullscreenElement === appShell) {
        await document.exitFullscreen();
      } else if (appShell.requestFullscreen) {
        await appShell.requestFullscreen();
      } else {
        showToast("Fullscreen mode is not supported by this browser.", true);
      }
    } catch (error) {
      showToast(error instanceof Error ? `Could not change fullscreen mode: ${error.message}` : "Could not change fullscreen mode.", true);
    }
  }

  fullscreenButton.addEventListener("click", toggleVisualizerFullscreen);
  document.addEventListener("fullscreenchange", updateFullscreenButton);
  updateFullscreenButton();

  function setPlaying(playing) {
    document.body.classList.toggle("is-playing", playing);
    playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    playButton.title = playing ? "Pause" : "Play";
    document.querySelector("#status-indicator").classList.toggle("playing", playing);
    updateStatusLabel();
  }

  function updateStatusLabel() {
    document.body.classList.toggle("is-playing", Boolean(state.liveInputMode) || !audio.paused);
    const label = state.liveInputMode === "microphone"
      ? "LISTENING TO ROOM"
      : state.liveInputMode === "system"
        ? "LISTENING TO SYSTEM AUDIO"
        : audio.paused ? "READY WHEN YOU ARE" : "NOW IN MOTION";
    document.querySelector("#status-label").textContent = label;
    document.querySelector("#status-indicator").classList.toggle("playing", Boolean(state.liveInputMode) || !audio.paused);
  }

  function stopLiveInput() {
    if (!state.liveInputStream) return;
    const stream = state.liveInputStream;
    state.liveInputStream = null;
    state.liveInputMode = null;
    if (state.liveInputSource) state.liveInputSource.disconnect();
    if (state.liveInputAnalyser) state.liveInputAnalyser.disconnect();
    if (state.liveInputSilenceGain) state.liveInputSilenceGain.disconnect();
    state.liveInputSource = null;
    state.liveInputAnalyser = null;
    state.liveInputSilenceGain = null;
    stream.getTracks().forEach((track) => track.stop());
    roomInputButton.setAttribute("aria-pressed", "false");
    systemInputButton.setAttribute("aria-pressed", "false");
    resetBeatTracking();
    updateStatusLabel();
  }

  async function toggleLiveInput(mode) {
    if (state.liveInputPending) return;
    if (state.liveInputMode === mode) {
      stopLiveInput();
      return;
    }
    stopLiveInput();
    state.liveInputPending = true;
    roomInputButton.disabled = true;
    systemInputButton.disabled = true;

    try {
      const capturePromise = mode === "microphone"
        ? navigator.mediaDevices.getUserMedia({ audio: true })
        : navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
      const [stream] = await Promise.all([capturePromise, setupAudioGraph()]);
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error(mode === "system"
          ? "No system audio was shared. Choose a screen and enable audio sharing."
          : "No microphone audio track was available.");
      }

      if (!audio.paused) audio.pause();
      const analyser = state.audioContext.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.45;
      const source = state.audioContext.createMediaStreamSource(stream);
      const silenceGain = state.audioContext.createGain();
      silenceGain.gain.value = 0;
      source.connect(analyser);
      analyser.connect(silenceGain);
      silenceGain.connect(state.audioContext.destination);

      state.liveInputAnalyser = analyser;
      state.liveInputSource = source;
      state.liveInputSilenceGain = silenceGain;
      state.liveInputStream = stream;
      state.liveInputMode = mode;
      roomInputButton.setAttribute("aria-pressed", String(mode === "microphone"));
      systemInputButton.setAttribute("aria-pressed", String(mode === "system"));
      stream.getAudioTracks().forEach((track) => {
        track.addEventListener("ended", () => {
          if (state.liveInputStream === stream) stopLiveInput();
        }, { once: true });
      });
      stream.getVideoTracks().forEach((track) => track.stop());
      resetBeatTracking();
      updateStatusLabel();
      showToast(mode === "microphone" ? "Listening to room audio." : "Listening to shared system audio.");
    } catch (error) {
      stopLiveInput();
      const message = error instanceof Error ? error.message : "Could not start live audio input.";
      showToast(message, true);
    } finally {
      state.liveInputPending = false;
      roomInputButton.disabled = false;
      systemInputButton.disabled = false;
    }
  }

  function unsupportedAudioMessage() {
    const track = tracks[state.currentIndex];
    const extension = track && getFileExtension(track.file);
    const format = extension ? `.${extension.toUpperCase()}` : "This";
    return `${format} audio could not be decoded by this browser. Try WAV, MP3, or AAC, or use a browser with support for this format.`;
  }

  function playbackErrorMessage(error, media = audio, trackIndex = state.currentIndex) {
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      return "Playback was blocked by browser autoplay. Press Play to start this track.";
    }
    if (media.error?.code === 4 || (error instanceof DOMException && error.name === "NotSupportedError")) {
      const track = tracks[trackIndex];
      const extension = track && getFileExtension(track.file);
      const format = extension ? `.${extension.toUpperCase()}` : "This";
      return `${format} audio could not be decoded by this browser. Try WAV, MP3, or AAC, or use a browser with support for this format.`;
    }
    return error instanceof Error ? error.message : "Could not play this audio file.";
  }

  function setTrackMetadata(track, index) {
    document.querySelector("#track-title").textContent = track.name;
    document.querySelector("#track-subtitle").textContent = track.artist || "Local audio";
    document.querySelector("#visualizer-title").textContent = track.name;
    document.querySelector("#visualizer-artist").textContent = track.artist;
    document.querySelector("#duration-time").textContent = formatTime(audio.duration);
    document.querySelector("#elapsed-time").textContent = "0:00";
    seekBar.value = "0";
    seekBar.style.setProperty("--range-progress", "0%");
    document.querySelector("#track-count").textContent = String(tracks.length);
    document.querySelector("#clear-queue").disabled = tracks.length === 0;
    document.querySelector("#drop-prompt").classList.add("hidden");
    renderTrackList();
    state.currentIndex = index;
    dropZone.classList.add("has-track");
  }

  function setTrackArtwork(url) {
    const artwork = document.querySelector("#track-art");
    artwork.style.backgroundImage = url ? `url("${url}")` : "";
    artwork.classList.toggle("has-cover", Boolean(url));
  }

  function parseTrackName(file) {
    const name = file.name.replace(/\.[^.]+$/, "").trim() || "Untitled track";
    const separator = name.match(/^(.+?)\s+-\s+(.+)$/);
    return separator ? { artist: separator[1].trim(), name: separator[2].trim() } : { artist: "", name };
  }

  function decodeId3TextFrame(frameData) {
    if (frameData.length < 2) return "";
    const decoderName = ["windows-1252", "utf-16", "utf-16be", "utf-8"][frameData[0]];
    if (!decoderName) return "";
    return new TextDecoder(decoderName)
      .decode(frameData.subarray(1))
      .split("\0")
      .map((value) => value.trim())
      .filter(Boolean)
      .join(", ");
  }

  function decodeSyncSafeInteger(bytes, offset) {
    return (bytes[offset] << 21) | (bytes[offset + 1] << 14) | (bytes[offset + 2] << 7) | bytes[offset + 3];
  }

  function findNullTerminator(bytes, start, encoding) {
    if (encoding === 1 || encoding === 2) {
      for (let index = start; index + 1 < bytes.length; index += 2) {
        if (bytes[index] === 0 && bytes[index + 1] === 0) return index + 2;
      }
      return -1;
    }
    const terminator = bytes.indexOf(0, start);
    return terminator < 0 ? -1 : terminator + 1;
  }

  async function readEmbeddedMetadata(file) {
    if (!/\.mp3$/i.test(file.name) && file.type !== "audio/mpeg") return null;
    const headerBytes = await file.slice(0, Math.min(file.size, 16 * 1024 * 1024)).arrayBuffer();
    const bytes = new Uint8Array(headerBytes);
    if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;

    const version = bytes[3];
    if (version < 2 || version > 4) return null;
    const metadata = { title: "", artist: "", artwork: null };
    const tagEnd = Math.min(bytes.length, 10 + decodeSyncSafeInteger(bytes, 6));
    let offset = 10;
    if (version >= 3 && (bytes[5] & 0x40) !== 0) {
      if (offset + 4 > tagEnd) return null;
      offset += version === 4
        ? decodeSyncSafeInteger(bytes, offset)
        : new DataView(bytes.buffer).getUint32(offset, false) + 4;
    }

    const titleFrame = version === 2 ? "TT2" : "TIT2";
    const artistFrame = version === 2 ? "TP1" : "TPE1";
    while (offset < tagEnd) {
      const headerLength = version === 2 ? 6 : 10;
      if (offset + headerLength > tagEnd || bytes[offset] === 0) break;
      const frameId = String.fromCharCode(...bytes.subarray(offset, offset + (version === 2 ? 3 : 4)));
      const frameSize = version === 2
        ? (bytes[offset + 3] << 16) | (bytes[offset + 4] << 8) | bytes[offset + 5]
        : version === 4
          ? decodeSyncSafeInteger(bytes, offset + 4)
          : new DataView(bytes.buffer).getUint32(offset + 4, false);
      const dataStart = offset + headerLength;
      const dataEnd = Math.min(tagEnd, dataStart + frameSize);
      if (frameSize <= 0 || dataEnd <= dataStart) break;

      if (frameId === titleFrame) metadata.title = decodeId3TextFrame(bytes.subarray(dataStart, dataEnd));
      if (frameId === artistFrame) metadata.artist = decodeId3TextFrame(bytes.subarray(dataStart, dataEnd));

      if ((frameId === "APIC" || frameId === "PIC") && dataEnd - dataStart > 6) {
        const encoding = bytes[dataStart];
        let imageType;
        let imageStart;
        if (frameId === "APIC") {
          let mimeEnd = bytes.indexOf(0, dataStart + 1);
          if (mimeEnd < 0 || mimeEnd >= dataEnd) {
            offset = dataEnd;
            continue;
          }
          imageType = new TextDecoder().decode(bytes.subarray(dataStart + 1, mimeEnd)).toLowerCase();
          const descriptionStart = mimeEnd + 2;
          imageStart = findNullTerminator(bytes.subarray(0, dataEnd), descriptionStart, encoding);
        } else {
          const imageFormat = String.fromCharCode(...bytes.subarray(dataStart + 1, dataStart + 4)).toUpperCase();
          imageType = imageFormat === "PNG" ? "image/png" : "image/jpeg";
          imageStart = findNullTerminator(bytes.subarray(0, dataEnd), dataStart + 5, encoding);
        }

        if (imageStart > 0 && imageStart < dataEnd && imageType.startsWith("image/")) {
          metadata.artwork = new Blob([bytes.slice(imageStart, dataEnd)], { type: imageType === "image/jpg" ? "image/jpeg" : imageType });
        }
      }
      offset = dataEnd;
    }
    return metadata;
  }

  async function loadTrackMetadata(track) {
    try {
      const metadata = await readEmbeddedMetadata(track.file);
      if (!metadata || !tracks.includes(track)) return;
      if (metadata.title) track.name = metadata.title;
      if (metadata.artist) track.artist = metadata.artist;
      if (metadata.artwork) {
        track.artworkUrl = URL.createObjectURL(metadata.artwork);
        state.objectUrls.add(track.artworkUrl);
      }

      if (metadata.title || metadata.artist) {
        renderTrackList();
      }
      if (tracks[state.currentIndex] === track) {
        document.querySelector("#track-title").textContent = track.name;
        document.querySelector("#track-subtitle").textContent = track.artist || "Local audio";
        document.querySelector("#visualizer-title").textContent = track.name;
        document.querySelector("#visualizer-artist").textContent = track.artist;
        if (track.artworkUrl) setTrackArtwork(track.artworkUrl);
      }
    } catch (error) {
      showToast(error instanceof Error ? `Could not read track metadata: ${error.message}` : "Could not read this track's metadata.", true);
    }
  }

  function addFiles(fileList) {
    const files = Array.from(fileList).filter((file) =>
      file.type.startsWith("audio/") || audioExtensions.has(getFileExtension(file)),
    );
    if (files.length === 0) {
      showToast("Choose audio files to add to your collection.", true);
      return;
    }

    const addedTracks = files.map((file) => {
      const details = parseTrackName(file);
      const url = URL.createObjectURL(file);
      state.objectUrls.add(url);
      return {
        file,
        url,
        name: details.name,
        artist: details.artist,
        artworkUrl: null,
      };
    });
    tracks.push(...addedTracks);
    addedTracks.forEach((track) => loadTrackMetadata(track));
    renderTrackList();
    document.querySelector("#track-count").textContent = String(tracks.length);
    document.querySelector("#clear-queue").disabled = false;
    document.querySelector("#queue-empty").classList.add("hidden");
    document.querySelector("#drop-prompt").classList.add("hidden");

    if (state.currentIndex === -1) {
      loadTrack(0, true);
    } else {
      showToast(`${addedTracks.length} ${addedTracks.length === 1 ? "track" : "tracks"} added.`);
    }
    fileInput.value = "";
  }

  function renderTrackList() {
    trackList.replaceChildren();
    tracks.forEach((track, index) => {
      const row = document.createElement("li");
      row.className = `track-row${index === state.currentIndex ? " active" : ""}`;
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.setAttribute("aria-label", `Play ${track.name}${track.artist ? ` by ${track.artist}` : ""}`);
      row.setAttribute("aria-current", index === state.currentIndex ? "true" : "false");

      const number = document.createElement("span");
      number.className = "track-index";
      number.textContent = index === state.currentIndex && !audio.paused ? "♫" : String(index + 1).padStart(2, "0");

      const copy = document.createElement("span");
      copy.className = "track-row-copy";
      const title = document.createElement("strong");
      title.textContent = track.name;
      const artist = document.createElement("span");
      artist.textContent = track.artist || track.file.name;
      copy.append(title, artist);

      const duration = document.createElement("span");
      duration.className = "track-duration";
      duration.textContent = track.duration ? formatTime(track.duration) : "--:--";

      row.append(number, copy, duration);
      row.addEventListener("click", () => selectTrack(index));
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectTrack(index);
        }
      });
      trackList.append(row);
    });
  }

  async function setupAudioGraph() {
    if (state.audioContext) {
      if (state.audioContext.state === "suspended") await state.audioContext.resume();
      return;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error("This browser does not support live audio visualization.");
    state.audioContext = new AudioContextClass();
    if (state.audioContext.state === "suspended") await state.audioContext.resume();
    state.analyser = state.audioContext.createAnalyser();
    state.analyser.fftSize = 2048;
    state.analyser.smoothingTimeConstant = 0.45;
    state.spectrumData = new Uint8Array(state.analyser.frequencyBinCount);
    state.previousSpectrum = new Uint8Array(state.analyser.frequencyBinCount);
    const source = state.audioContext.createMediaElementSource(audio);
    source.connect(state.analyser);
    state.analyser.connect(state.audioContext.destination);
  }

  function captureBeatSample(time) {
    const analyser = state.liveInputAnalyser || state.analyser;
    if (!analyser || !state.spectrumData || !state.previousSpectrum) return;
    if (!state.liveInputStream && audio.paused) {
      const elapsed = state.lastBeatSampleAt ? Math.min(100, time - state.lastBeatSampleAt) : 16;
      const release = 1 - Math.exp(-elapsed / 260);
      Object.keys(state.audioBands).forEach((band) => { state.audioBands[band] *= 1 - release; });
      state.lastBeatSampleAt = time;
      return;
    }
    if (state.lastBeatSampleAt && time - state.lastBeatSampleAt > 100) state.previousSpectrum.fill(0);
    if (time - state.lastBeatSampleAt < 16) return;
    const elapsed = state.lastBeatSampleAt ? time - state.lastBeatSampleAt : 16;
    state.lastBeatSampleAt = time;
    analyser.getByteFrequencyData(state.spectrumData);

    const sampleRate = state.audioContext.sampleRate;
    const binWidth = sampleRate / analyser.fftSize;
    const bandEnergy = (lowFrequency, highFrequency) => {
      const firstBin = Math.max(1, Math.ceil(lowFrequency / binWidth));
      const lastBin = Math.min(state.spectrumData.length, Math.ceil(highFrequency / binWidth));
      let energy = 0;
      for (let index = firstBin; index < lastBin; index += 1) {
        const magnitude = state.spectrumData[index] / 255;
        energy += magnitude * magnitude;
      }
      return Math.min(1, Math.sqrt(energy / Math.max(1, lastBin - firstBin)) * 2.5);
    };
    const attack = 1 - Math.exp(-elapsed / 38);
    const release = 1 - Math.exp(-elapsed / 260);
    [["bass", 20, 150], ["bassMotion", 60, 150], ["mids", 150, 2000], ["highs", 2000, 4000]].forEach(([name, low, high]) => {
      const target = bandEnergy(low, high);
      const current = state.audioBands[name];
      state.audioBands[name] = current + (target - current) * (target > current ? attack : release);
    });
    state.audioBands.rhythm *= Math.exp(-elapsed / 190);

    let flux = 0;
    const bassBins = Math.min(14, state.spectrumData.length);
    for (let index = 2; index < bassBins; index += 1) {
      flux += Math.max(0, state.spectrumData[index] - state.previousSpectrum[index]);
    }
    flux /= Math.max(1, bassBins - 2);
    state.previousSpectrum.set(state.spectrumData);
    const triggeredBeat = flux > Math.max(2, state.beatFluxFloor * 1.8) && time - state.lastVisualBeatAt > 220;
    if (triggeredBeat) {
      state.lastVisualBeatAt = time;
      state.audioBands.rhythm = 1;
    }
    state.beatFluxFloor += (flux - state.beatFluxFloor) * (triggeredBeat ? 0.015 : 0.06);
  }

  function resetBeatTracking() {
    state.lastBeatSampleAt = 0;
    state.beatFluxFloor = 0;
    state.lastVisualBeatAt = 0;
    state.audioBands.rhythm = 0;
    if (state.previousSpectrum) state.previousSpectrum.fill(0);
  }

  async function selectTrack(index) {
    if (!tracks[index]) return;
    await loadTrack(index, !audio.paused);
  }


  async function loadTrack(index, autoplay = false) {
    const track = tracks[index];
    if (!track) return;
    state.currentIndex = index;
    resetBeatTracking();
    audio.src = track.url;
    audio.load();
    setTrackMetadata(track, index);
    setTrackArtwork(track.artworkUrl);

    if (autoplay) {
      try {
        await setupAudioGraph();
        await audio.play();
      } catch (error) {
        setPlaying(false);
        showToast(playbackErrorMessage(error), true);
      }
    } else {
      setPlaying(false);
    }
  }

  async function togglePlayback() {
    if (state.currentIndex === -1) {
      fileInput.click();
      return;
    }
    try {
      await setupAudioGraph();
      if (audio.paused) await audio.play();
      else audio.pause();
    } catch (error) {
      setPlaying(false);
      showToast(playbackErrorMessage(error), true);
    }
  }

  function stepTrack(direction) {
    if (!tracks.length) {
      fileInput.click();
      return;
    }
    const nextIndex = state.currentIndex < 0
      ? 0
      : (state.currentIndex + direction + tracks.length) % tracks.length;
    selectTrack(nextIndex);
  }

  function resizeCanvas() {
    const bounds = canvas.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(bounds.width * pixelRatio));
    const height = Math.max(1, Math.floor(bounds.height * pixelRatio));
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
  }

  function createIcosphere(subdivisions) {
    const t = (1 + Math.sqrt(5)) / 2;
    const vertices = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map((vertex) => {
      const length = Math.hypot(...vertex);
      return vertex.map((component) => component / length);
    });
    let faces = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];

    for (let level = 0; level < subdivisions; level += 1) {
      const midpointCache = new Map();
      const midpoint = (first, second) => {
        const key = first < second ? `${first}:${second}` : `${second}:${first}`;
        if (midpointCache.has(key)) return midpointCache.get(key);
        const a = vertices[first];
        const b = vertices[second];
        const point = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
        const length = Math.hypot(...point);
        const index = vertices.push(point.map((component) => component / length)) - 1;
        midpointCache.set(key, index);
        return index;
      };
      const refined = [];
      faces.forEach(([a, b, c]) => {
        const ab = midpoint(a, b);
        const bc = midpoint(b, c);
        const ca = midpoint(c, a);
        refined.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
      });
      faces = refined;
    }

    return {
      positions: new Float32Array(vertices.flat()),
      indices: new Uint16Array(faces.flat()),
      indexCount: faces.length * 3,
    };
  }

  function setupOrbRenderer() {
    if (!gl) throw new Error("WebGL is unavailable; this visualizer needs hardware-accelerated graphics.");

    const vertexSource = `
      attribute vec3 aPosition;
      uniform float uTime;
      uniform float uBass;
      uniform float uBassMotion;
      uniform float uMid;
      uniform float uHigh;
      uniform float uRhythm;
      uniform vec2 uRotation;
      uniform vec2 uScale;
      uniform vec3 uTouch;
      uniform vec2 uTilt;
      varying vec3 vNormal;
      varying vec3 vViewPosition;
      varying float vDisplacement;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      vec3 gradientAt(vec3 p) {
        float seed = hash31(p) * 6.2831853;
        float tilt = hash31(p + 19.19) * 6.2831853;
        return normalize(vec3(cos(seed) * cos(tilt), sin(seed) * cos(tilt), sin(tilt)));
      }

      float perlinNoise(vec3 p) {
        vec3 cell = floor(p);
        vec3 f = fract(p);
        vec3 blend = f * f * (3.0 - 2.0 * f);
        float n000 = dot(gradientAt(cell), f);
        float n100 = dot(gradientAt(cell + vec3(1.0, 0.0, 0.0)), f - vec3(1.0, 0.0, 0.0));
        float n010 = dot(gradientAt(cell + vec3(0.0, 1.0, 0.0)), f - vec3(0.0, 1.0, 0.0));
        float n110 = dot(gradientAt(cell + vec3(1.0, 1.0, 0.0)), f - vec3(1.0, 1.0, 0.0));
        float n001 = dot(gradientAt(cell + vec3(0.0, 0.0, 1.0)), f - vec3(0.0, 0.0, 1.0));
        float n101 = dot(gradientAt(cell + vec3(1.0, 0.0, 1.0)), f - vec3(1.0, 0.0, 1.0));
        float n011 = dot(gradientAt(cell + vec3(0.0, 1.0, 1.0)), f - vec3(0.0, 1.0, 1.0));
        float n111 = dot(gradientAt(cell + vec3(1.0, 1.0, 1.0)), f - vec3(1.0, 1.0, 1.0));
        float nx00 = mix(n000, n100, blend.x);
        float nx10 = mix(n010, n110, blend.x);
        float nx01 = mix(n001, n101, blend.x);
        float nx11 = mix(n011, n111, blend.x);
        return mix(mix(nx00, nx10, blend.y), mix(nx01, nx11, blend.y), blend.z) * 1.8;
      }

      void main() {
        vec3 normal = normalize(aPosition);
        float noiseFrequency = 2.4 + uMid * 4.2;
        float noise = perlinNoise(aPosition * noiseFrequency + vec3(uTime * 0.18, uTime * 0.13, -uTime * 0.16));
        vec3 waveSource = normalize(vec3(sin(uTime * 0.23), cos(uTime * 0.19), sin(uTime * 0.31)));
        float waveDistance = acos(clamp(dot(normal, waveSource), -1.0, 1.0));
        float wavePhase = waveDistance * 13.0 - uTime * (2.0 + uBass * 6.0) + noise * 1.4;
        float waterWave = sin(wavePhase) * (0.012 + uBass * 0.14);
        float midRipple = perlinNoise(aPosition * (8.0 + uMid * 10.0) + uTime * 0.3) * uMid * 0.055;
        float trebleRipple = sin(waveDistance * (18.0 + uHigh * 24.0) - uTime * 7.0) * uHigh * 0.028;
        float beatRipple = sin(waveDistance * 9.0 - uTime * 4.8) * uRhythm * 0.065;
        float beatPulse = uRhythm * 0.035;
        float tiltPool = max(0.0, dot(normal, normalize(vec3(uTilt.x, -uTilt.y, 0.48)))) * length(uTilt) * 0.14;
        float baseDisplacement = waterWave + midRipple + trebleRipple + beatRipple + beatPulse + tiltPool;
        vec3 displaced = aPosition + normal * baseDisplacement;

        float sx = sin(uRotation.x);
        float cx = cos(uRotation.x);
        float sy = sin(uRotation.y);
        float cy = cos(uRotation.y);
        float rotatedY = cx * displaced.y - sx * displaced.z;
        float rotatedZ = sx * displaced.y + cx * displaced.z;
        vec3 rotated = vec3(
          cy * displaced.x + sy * rotatedZ,
          rotatedY,
          -sy * displaced.x + cy * rotatedZ
        );
        float bassPush = uBassMotion * 0.22;
        rotated.z += bassPush;
        float touchDistance = length(rotated.xy - uTouch.xy);
        float touchField = exp(-touchDistance * touchDistance * 13.0) * step(0.0, rotated.z);
        float touchRipple = sin(touchDistance * 30.0 - uTime * 16.0) * exp(-touchDistance * 2.8) * uTouch.z;
        float touchDisplacement = touchField * uTouch.z * 0.28 + touchRipple * 0.055;
        rotated += normalize(rotated) * touchDisplacement;
        vDisplacement = baseDisplacement + touchDisplacement;
        vec3 rotatedNormal = vec3(
          cy * normal.x + sy * (sx * normal.y + cx * normal.z),
          cx * normal.y - sx * normal.z,
          -sy * normal.x + cy * (sx * normal.y + cx * normal.z)
        );
        vNormal = normalize(rotatedNormal);
        vViewPosition = vec3(rotated.xy, rotated.z - 3.2);
        float bassScale = 1.0 + uBassMotion * 0.3;
        gl_Position = vec4(rotated.x * uScale.x * bassScale, rotated.y * uScale.y * bassScale, -rotated.z * 0.34, 1.0);
      }
    `;
    const fragmentSource = `
      precision highp float;

      void main() {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      }
    `;
    const compileShader = (type, source) => {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("Could not allocate a WebGL shader.");
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader) || "Unknown shader compilation error.";
        gl.deleteShader(shader);
        throw new Error(`Could not compile the ferrofluid shader: ${message}`);
      }
      return shader;
    };
    const program = gl.createProgram();
    if (!program) throw new Error("Could not allocate the WebGL renderer.");
    const vertexShader = compileShader(gl.VERTEX_SHADER, vertexSource);
    const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) || "Unknown shader link error.";
      gl.deleteProgram(program);
      throw new Error(`Could not link the ferrofluid renderer: ${message}`);
    }

    const mesh = createIcosphere(5);
    const vertexBuffer = gl.createBuffer();
    const indexBuffer = gl.createBuffer();
    if (!vertexBuffer || !indexBuffer) throw new Error("Could not allocate the 3D orb mesh.");
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.useProgram(program);
    const position = gl.getAttribLocation(program, "aPosition");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(1, 1, 1, 1);
    const uniforms = Object.fromEntries(
      ["uTime", "uBass", "uBassMotion", "uMid", "uHigh", "uRhythm", "uRotation", "uScale", "uTouch", "uTilt"]
        .map((name) => [name, gl.getUniformLocation(program, name)]),
    );
    return { program, vertexBuffer, indexBuffer, indexCount: mesh.indexCount, uniforms };
  }

  async function enableDeviceTilt() {
    if (state.tiltListening || !window.DeviceOrientationEvent) return;
    try {
      if (typeof window.DeviceOrientationEvent.requestPermission === "function") {
        const permission = await window.DeviceOrientationEvent.requestPermission();
        if (permission !== "granted") return;
      }
      window.addEventListener("deviceorientation", (event) => {
        if (event.gamma === null || event.beta === null) return;
        if (!state.tiltBaseline) {
          state.tiltBaseline = { gamma: event.gamma, beta: event.beta };
          return;
        }
        state.tiltX = Math.max(-1, Math.min(1, (event.gamma - state.tiltBaseline.gamma) / 35));
        state.tiltY = Math.max(-1, Math.min(1, (event.beta - state.tiltBaseline.beta) / 35));
      }, { passive: true });
      state.tiltListening = true;
    } catch (error) {
      showToast(error instanceof Error ? `Could not enable device tilt: ${error.message}` : "Could not enable device tilt.", true);
    }
  }

  function updateTouch(event) {
    const bounds = canvas.getBoundingClientRect();
    state.touchX = event.clientX - bounds.left;
    state.touchY = event.clientY - bounds.top;
    state.touchStartedAt = performance.now();
  }

  canvas.addEventListener("pointerdown", (event) => {
    updateTouch(event);
    enableDeviceTilt();
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.buttons) updateTouch(event);
  });

  function drawOrb(time) {
    const { program, indexCount, uniforms } = state.orbRenderer;
    const width = canvas.width;
    const height = canvas.height;
    const aspect = width / height;
    const scaleY = 0.57 * Math.min(aspect, 1 / aspect);
    const age = state.touchStartedAt ? (performance.now() - state.touchStartedAt) / 1000 : 10;
    const touchStrength = Math.exp(-age * 2.2);
    const radiusPixels = Math.min(canvas.clientWidth, canvas.clientHeight) * 0.285;
    const rotationX = (reducedMotion ? 0 : time * 0.00012) + state.tiltY * 0.34;
    const rotationY = (reducedMotion ? 0 : time * 0.00008) + state.tiltX * 0.34;

    gl.useProgram(program);
    gl.uniform1f(uniforms.uTime, reducedMotion ? 0 : time * 0.001);
    gl.uniform1f(uniforms.uBass, state.audioBands.bass);
    gl.uniform1f(uniforms.uBassMotion, state.audioBands.bassMotion);
    gl.uniform1f(uniforms.uMid, state.audioBands.mids);
    gl.uniform1f(uniforms.uHigh, state.audioBands.highs);
    gl.uniform1f(uniforms.uRhythm, state.audioBands.rhythm);
    gl.uniform2f(uniforms.uRotation, rotationX, rotationY);
    gl.uniform2f(uniforms.uScale, scaleY / aspect, scaleY);
    gl.uniform3f(
      uniforms.uTouch,
      (state.touchX - canvas.clientWidth * 0.5) / radiusPixels,
      (canvas.clientHeight * 0.5 - state.touchY) / radiusPixels,
      touchStrength,
    );
    gl.uniform2f(uniforms.uTilt, state.tiltX, state.tiltY);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
  }

  function renderFrame(time) {
    resizeCanvas();
    captureBeatSample(time);
    drawOrb(time);

    state.animationFrame = window.requestAnimationFrame(renderFrame);
  }

  function updateRange(range, value, maximum) {
    const percent = maximum > 0 ? Math.min(100, Math.max(0, (value / maximum) * 100)) : 0;
    range.style.setProperty("--range-progress", `${percent}%`);
  }

  function clearTracks() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    tracks.splice(0, tracks.length);
    state.currentIndex = -1;
    loopMode = "off";
    updateLoopButton();
    setPlaying(false);
    renderTrackList();
    document.querySelector("#track-title").textContent = "Nothing playing yet";
    document.querySelector("#track-subtitle").textContent = "Add a track to get started";
    document.querySelector("#visualizer-title").textContent = "";
    document.querySelector("#visualizer-artist").textContent = "";
    document.querySelector("#track-count").textContent = "0";
    document.querySelector("#duration-time").textContent = "0:00";
    document.querySelector("#elapsed-time").textContent = "0:00";
    document.querySelector("#clear-queue").disabled = true;
    document.querySelector("#queue-empty").classList.remove("hidden");
    document.querySelector("#drop-prompt").classList.remove("hidden");
    dropZone.classList.remove("has-track");
    seekBar.value = "0";
    updateRange(seekBar, 0, 1000);
    setTrackArtwork(null);

    for (const url of state.objectUrls) URL.revokeObjectURL(url);
    state.objectUrls.clear();
    showToast("Your collection is clear.");
  }

  document.querySelector("#add-tracks").addEventListener("click", () => fileInput.click());
  document.querySelector("#upload-drop").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => addFiles(fileInput.files));
  document.querySelector("#clear-queue").addEventListener("click", clearTracks);
  playButton.addEventListener("click", togglePlayback);
  roomInputButton.addEventListener("click", () => toggleLiveInput("microphone"));
  systemInputButton.addEventListener("click", () => toggleLiveInput("system"));
  document.querySelector("#previous-track").addEventListener("click", () => {
    if (audio.currentTime > 3) audio.currentTime = 0;
    else stepTrack(-1);
  });
  document.querySelector("#next-track").addEventListener("click", () => stepTrack(1));
  loopButton.addEventListener("click", () => {
    loopMode = loopMode === "off" ? "track" : loopMode === "track" ? "queue" : "off";
    updateLoopButton();
  });
  queueButton.addEventListener("click", () => {
    queueVisible = !queueVisible;
    updateQueueVisibility();
  });
  closeQueueButton.addEventListener("click", () => {
    queueVisible = false;
    updateQueueVisibility();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (queueVisible) {
      queueVisible = false;
      updateQueueVisibility();
    }
  });

  audio.addEventListener("play", () => {
    resetBeatTracking();
    setPlaying(true);
    renderTrackList();
  });
  audio.addEventListener("pause", () => {
    setPlaying(false);
    renderTrackList();
  });
  audio.addEventListener("timeupdate", () => {
    document.querySelector("#elapsed-time").textContent = formatTime(audio.currentTime);
    const progress = audio.duration ? (audio.currentTime / audio.duration) * 1000 : 0;
    seekBar.value = String(progress);
    updateRange(seekBar, progress, 1000);
  });
  audio.addEventListener("loadedmetadata", () => {
    document.querySelector("#duration-time").textContent = formatTime(audio.duration);
    const track = tracks[state.currentIndex];
    if (track) {
      track.duration = audio.duration;
      renderTrackList();
    }
  });
  audio.addEventListener("ended", async () => {
    if (loopMode === "track" && state.currentIndex >= 0) {
      audio.currentTime = 0;
      try {
        await audio.play();
      } catch (error) {
        setPlaying(false);
        showToast(playbackErrorMessage(error), true);
      }
    } else if (state.currentIndex < tracks.length - 1) {
      loadTrack(state.currentIndex + 1, true);
    } else if (loopMode === "queue" && tracks.length > 0) {
      loadTrack(0, true);
    } else {
      setPlaying(false);
    }
  });
  audio.addEventListener("error", () => {
    if (!audio.currentSrc) return;
    setPlaying(false);
    showToast(unsupportedAudioMessage(), true);
  });

  seekBar.addEventListener("input", () => {
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    resetBeatTracking();
    audio.currentTime = (Number(seekBar.value) / 1000) * audio.duration;
    updateRange(seekBar, Number(seekBar.value), 1000);
  });
  volumeBar.addEventListener("input", () => {
    audio.volume = Number(volumeBar.value);
    updateRange(volumeBar, audio.volume, 1);
  });
  audio.volume = Number(volumeBar.value);
  updateLoopButton();
  updateQueueVisibility();

  [dropZone, document.querySelector("#upload-drop")].forEach((zone) => {
    zone.addEventListener("dragover", (event) => {
      event.preventDefault();
      zone.classList.add("drag-over");
    });
    zone.addEventListener("dragleave", (event) => {
      if (!zone.contains(event.relatedTarget)) zone.classList.remove("drag-over");
    });
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      zone.classList.remove("drag-over");
      addFiles(event.dataTransfer.files);
    });
  });
  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("drop", (event) => event.preventDefault());
  window.addEventListener("beforeunload", () => {
    stopLiveInput();
    for (const url of state.objectUrls) URL.revokeObjectURL(url);
    if (state.audioContext && state.audioContext.state !== "closed") state.audioContext.close();
    window.cancelAnimationFrame(state.animationFrame);
  });

  try {
    state.orbRenderer = setupOrbRenderer();
  } catch (error) {
    console.error("Could not initialize the 3D ferrofluid visualizer.", error);
    showToast(error instanceof Error ? error.message : "Could not initialize the 3D visualizer.", true);
    return;
  }

  renderFrame(0);
})();

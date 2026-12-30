async function playLoadedAudioFromSettings() {
  const tries = 10;
  const timeout = 50;
  for (let i = 0; i < tries; i++) {
    if (settings.currentPlayingAlbum && settings.currentTrackIndex >= 0) {
      const opts = {
        pushPrev: null,
        startTrackFromBeginningOnStartUp:
          settings.startTrackFromBeginningOnStartUp,
        firstLoad: true,
      };
      await playTrack(
        settings.currentTrackIndex,
        settings.currentPlayingAlbum,
        opts,
      );
      return true;
    }

    if (i < tries - 1) {
      await new Promise((resolve) => setTimeout(resolve, timeout));
    }
  }
  return false; // fallback
}

// Play track by index
//// TODO: Make the audioSources work on the backend so its able to play without any window opened

function getCompressedInfo(album) {
  return { path: album.path };
}

async function getLessCompressedInfo(album, index) {
  // Keep only essential album info

  if (!album?.info?.trackList) {
    album = await getUncompressedInfo(album, index);
  }

  const compressedAlbum = {
    path: album.path,
    info: {
      description: album.info.description,
      trackList: [],
    },
  };

  for (let i = 0; i < index; i++) {
    compressedAlbum.info.trackList.push(null);
  }
  compressedAlbum.info.trackList.push(getAlbumTrack(album, index));

  return compressedAlbum;
}

async function getUncompressedInfo(album, index) {
  const tries = 10;
  const timeout = 50;
  for (let i = 0; i < tries; i++) {
    try {
      const ready = songsMap && songsMap.size > 0;
      if (ready) {
        return getLatestAlbumInfo(album);
      }
    } catch (err) {
      // songsMap is not defiened for now.
    }

    if (i < tries - 1) {
      await new Promise((resolve) => setTimeout(resolve, timeout));
    }
  }
  return album?.info?.trackList ? album : null; // fallback
}

function getLatestAlbumInfo(album) {
  if (!album?.path) return album;
  const fullAlbum = songsMap.get(album.path);
  return fullAlbum || album;
}

function getLatestTrackInfo(track) {
  const latestAlbum = getLatestAlbumInfo(settings.currentPlayingAlbum);
  const latestTrack = getAlbumTrack(latestAlbum, settings.currentTrackIndex);
  if (!latestTrack) return track;

  settings.currentPlayingAlbum = latestAlbum;
  return latestTrack;
}

function updateTotalTimeFromTrack(track) {
  const duration = Number(track?.duration);
  totalTimeEl.textContent =
    Number.isFinite(duration) && duration > 0 ? formatTime(duration) : "--:--";
}

function updateTrackDurationFromLoadedAudio(track) {
  const duration = Number(audioPlayer.duration);
  if (!Number.isFinite(duration) || duration <= 0) return;

  track.duration = duration;
  updateTotalTimeFromTrack(track);
}

const preloadAudioCache = new Map();
const _decodedAudioCache = new Map();
let _decodedM4pCache = _decodedAudioCache;

function getTrackCacheKey(track) {
  return track?.path || "";
}

function preloadTrackAudio(track, url) {
  const key = getTrackCacheKey(track);
  if (!key || !url || preloadAudioCache.has(key)) return;

  const preloadAudio = new Audio();
  preloadAudio.preload = "auto";
  preloadAudio.src = url;
  preloadAudio.load();

  preloadAudioCache.set(key, preloadAudio);
  if (preloadAudioCache.size > 6) {
    const oldestKey = preloadAudioCache.keys().next().value;
    preloadAudioCache.delete(oldestKey);
  }
}

async function playTrack(
  index,
  album = settings.currentPlayingAlbum,
  opts = {},
) {
  const {
    pushPrev = true,
    startTrackFromBeginningOnStartUp = true,
    firstLoad = false,
  } = opts;

  if (!album) return;

  album = await getUncompressedInfo(album);

  if (!getAlbumTrack(album, index)) return;

  let sourcesToUpdate = [true, true, true];
  let sources = [0, 1, 2];
  let done = false;
  for (let i = 0; i < audioSources.length; ++i) {
    if (done) break;
    const src = audioSources[i];
    // if it misses a attribute, no need to check for attribute 💯
    if (!src.hasAttribute("data-index") || !src.hasAttribute("data-album-path"))
      continue; // skips.
    const srcIndex = parseInt(src.getAttribute("data-index"), 10);
    const srcAlbumPath = src.getAttribute("data-album-path");

    if (srcIndex === index && srcAlbumPath === album.path) {
      switch (i) {
        case 0:
          audioSource = audioSources[0];
          audioSources[0].id = "curr";
          audioSources[1].id = "prev";
          audioSources[2].id = "next";
          sourcesToUpdate[0] = false;
          sourcesToUpdate[1] = false;

          sources[0] = 1;
          sources[1] = 0;
          sources[2] = 2;
          done = true;
          break;
        case 1: {
          settings.currentPlayingAlbum = album;
          settings.currentTrackIndex = index;
          loadTrack(
            getAlbumTrack(album, index),
            startTrackFromBeginningOnStartUp,
            firstLoad,
          );
          updateMediaSessionMetadata(
            getAlbumTrack(album, index),
            settings.currentPlayingAlbum.info.description,
          );
          saveSettings();
          return;
        }
        case 2: {
          audioSource = audioSources[2];
          audioSources[0].id = "next";
          audioSources[1].id = "prev";
          audioSources[2].id = "curr";
          sourcesToUpdate[1] = false;
          sourcesToUpdate[2] = false;

          sources[0] = 2;
          sources[1] = 0;
          sources[2] = 1;
          done = true;
          break;
        }
      }
    }
  }

  // Save current into history before switching (unless we're explicitly navigating "back")
  // the null is when its loaded from saves, as the thing that I saving here is the saved track playing to go back or forward.
  // bc I assume the track is different from the saved one, or the user clicked on it again.
  if (settings.currentPlayingAlbum && settings.currentTrackIndex >= 0) {
    if (pushPrev && pushPrev !== null) {
      settings.previousTracks.push({
        album: getCompressedInfo(settings.currentPlayingAlbum),
        index: settings.currentTrackIndex,
      });
      settings.previousTracks = settings.previousTracks.slice(
        -settings.maxSavedTracks,
      ); // limit previousTracks size
    } else if (pushPrev !== null) {
      settings.nextTracks.unshift({
        album: getCompressedInfo(settings.currentPlayingAlbum),
        index: settings.currentTrackIndex,
      });
      settings.nextTracks = settings.nextTracks.slice(-settings.maxSavedTracks); // limit nextTracks size
    }
  }

  settings.currentPlayingAlbum = album;
  settings.currentTrackIndex = index;

  // Update track highlight (works when the album view is the one currently open)
  if (settings.currentAlbum !== null) {
    document
      .querySelectorAll(".track-item")
      .forEach((item) => item.classList.remove("active"));
    if (settings.currentAlbum.path === album.path) {
      const activeEl = document.querySelector(
        `.track-item[data-index="${index}"]`,
      );
      if (activeEl) activeEl.classList.add("active");
    }
  } // no need to remove any track-item active mode if settings.currentAlbum is null
  const currTrack = getAlbumTrack(album, index);
  let alreadyLoadedTrack = false;

  for (let i = 0; i < sources.length; ++i) {
    if (sources[i] === 1) {
      if (!sourcesToUpdate[i]) {
        loadTrack(currTrack, startTrackFromBeginningOnStartUp, firstLoad);
        alreadyLoadedTrack = true;
      } else {
        break;
      }
    }
  }

  const updateOrder = [1, 0, 2];
  for (const i of updateOrder) {
    sourceUpdate = sourcesToUpdate[sources[i]];
    if (!sourceUpdate) continue; // skips.

    let albumPathAndIndex = [null, null];
    let track = null;
    switch (i) {
      case 0: // prev
        if (settings.previousTracks.length === 0) continue;
        const prev =
          settings.previousTracks[settings.previousTracks.length - 1];
        if (!prev || !prev.album || prev.index == null) continue;

        prev.album = await getLessCompressedInfo(prev.album, prev.index);
        albumPathAndIndex[0] = prev.album.path;
        albumPathAndIndex[1] = prev.index;
        track = getAlbumTrack(prev.album, prev.index);
        break;
      case 1: // curr
        albumPathAndIndex[0] = album.path;
        albumPathAndIndex[1] = index;
        track = currTrack;
        break;
      case 2: // next
        if (settings.nextTracks.length === 0) continue;
        const next = settings.nextTracks[0];
        if (!next || !next.album || next.index == null) continue;
        next.album = await getLessCompressedInfo(next.album, next.index);
        albumPathAndIndex[0] = next.album.path;
        albumPathAndIndex[1] = next.index;
        track = getAlbumTrack(next.album, next.index);
    }

    if (track !== null && track?.path) {
      // load track to audioSource
      await loadTrackToAudioSource(track, albumPathAndIndex, audioSources[i]);
      if (track === currTrack && !alreadyLoadedTrack) {
        loadTrack(currTrack, startTrackFromBeginningOnStartUp, firstLoad);
        alreadyLoadedTrack = true;
      }
    }
  }

  getAudioSource();
  updateMediaSessionMetadata(
    currTrack,
    settings.currentPlayingAlbum.info.description,
  );
  saveSettings();
}

function loadTrack(currTrack, startTrackFromBeginningOnStartUp, firstLoad) {
  currTrack = getLatestTrackInfo(currTrack);
  audioSource = audioPlayer.querySelector("#curr");
  audioPlayer.src = audioSource.src;

  audioPlayer.addEventListener(
    "loadedmetadata",
    function handleLoadedMetadata() {
      updateTrackDurationFromLoadedAudio(currTrack);
    },
    { once: true },
  );

  audioPlayer.pause();
  audioPlayer.currentTime = 0;
  audioPlayer.load();

  // if it ins't playing from the start, put the tracked time from settings to the audio player.
  if (!startTrackFromBeginningOnStartUp && !isNaN(settings.tracksTimer)) {
    audioPlayer.currentTime = settings.tracksTimer;
    currentTimeEl.textContent = formatTime(audioPlayer.currentTime);
  }

  if (!settings.isPlayingMusic && firstLoad) {
    audioPlayer.pause();
    setPlaybackState(false, false);
  } else {
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    audioPlayer.play().catch((err) => {
      console.error("Playback error:", err, "\nFOR:", currTrack.path);
    });
    setPlaybackState(true, false);
  }
  // Update now playing info
  nowPlayingTitle.textContent = getTrackName(currTrack);
  nowPlayingArtist.textContent =
    settings.currentPlayingAlbum.info.description.author;

  updateOverflowsOnNowPlaying();

  applyCoverBackground(
    nowPlayingArtSmall,
    settings.currentPlayingAlbum.info.description.cover,
  );

  updateTotalTimeFromTrack(currTrack);
  initAudioGraph();
}

async function loadTrackToAudioSource(track, albumPathAndIndex, src) {
  const ext = track.path.split(".").pop().toLowerCase();
  let url = track.path.replace(/\\/g, "/");

  switch (ext) {
    case "mp3":
      src.type = "audio/mpeg";
      break;
    case "m4a":
    case "mov":
    case "aac":
      src.type = "audio/mp4";
      break;
    case "aif":
    case "aiff": {
      src.type = "audio/wav";
      let decoded = _decodedAudioCache.get(track.path);
      if (!decoded) {
        try {
          decoded = await ipcRenderer.invoke("decode-aif", track.path);
          _decodedAudioCache.set(track.path, decoded);
        } catch (err) {
          console.error("Error decoding aif file:", err);
          return;
        }
      }
      url = decoded;
      break;
    }
    case "flac":
      src.type = "audio/flac";
      break;
    case "wav":
      src.type = "audio/wav";
      break;
    case "ogg":
      src.type = "audio/ogg";
      break;
    case "m4p": {
      src.type = "audio/mp4";
      let decoded = _decodedM4pCache.get(track.path);
      if (!decoded) {
        try {
          decoded = await ipcRenderer.invoke("decode-m4p", track.path);
          _decodedM4pCache.set(track.path, decoded);
        } catch (err) {
          console.error("Error decoding m4p file:", err);
          return;
        }
      }
      url = decoded;
      break;
    }
    default:
      console.error("Unsupported audio format:", ext);
      return;
  }

  // Only poke the DOM when the value actually changes.
  if (src.src !== url) src.src = url;
  preloadTrackAudio(track, url);

  src.setAttribute("data-album-path", albumPathAndIndex[0]);
  src.setAttribute("data-index", albumPathAndIndex[1]);
}

// Web Audio API context and filter
let audioCtx;
let sourceNode;
let filterNode;

function initAudioGraph() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    sourceNode = audioCtx.createMediaElementSource(audioPlayer);

    // Create a low-pass filter
    filterNode = audioCtx.createBiquadFilter();
    filterNode.type = "lowpass";
    filterNode.frequency.value = 20000; // start clear
    filterNode.Q.value = 1;

    // Connect: source -> filter -> destination
    sourceNode.connect(filterNode);
    filterNode.connect(audioCtx.destination);
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
}

function getMimeTypeFromUrl(url) {
  const ext = url.split(".").pop().toLowerCase().split("?")[0].split("#")[0];
  switch (ext) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "svg":
      return "image/svg+xml";
    default:
      return "image/*";
  }
}

function getImgBase64AndMimeType(filePath) {
  const mime = getMimeTypeFromUrl(filePath);
  const data = fs.readFileSync(filePath);
  const base64 = data.toString("base64");
  return [`data:${mime};base64,${base64}`, mime];
}

async function updateMediaSessionMetadata(track, albumDescription) {
  if (!("mediaSession" in navigator)) return;

  let cover = "";
  let mimeType = "image/*";

  if (albumDescription?.cover) {
    if (!fs.existsSync(settings.currentPlayingAlbum.info.description.cover)) {
      const fullAlbum = songsMap.get(settings.currentPlayingAlbum.path);
      settings.currentPlayingAlbum = fullAlbum;
      albumDescription = fullAlbum.info.description;
    }
    [cover, mimeType] = getImgBase64AndMimeType(albumDescription.cover);
  }

  if (cover?.length > 2048) {
    cover = await compressCover(cover);
  }

  navigator.mediaSession.metadata = new MediaMetadata({
    title: getTrackName(track, true),
    artist: albumDescription?.author || "",
    album: albumDescription?.title || "",
    artwork: cover
      ? [
          { src: cover, sizes: "512x512", type: mimeType },
          { src: cover, sizes: "256x256", type: mimeType },
        ]
      : [],
  });
}

async function compressCover(
  src,
  {
    maxSize = 512,
    maxBytes = 4096 * 1024,
    initialQuality = 0.85,
    minQuality = 0.5,
    qualityStep = 0.05,
  } = {},
) {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;

  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });

  // center-crop to square
  const side = Math.min(img.width, img.height);
  const sx = (img.width - side) / 2;
  const sy = (img.height - side) / 2;

  const canvas = document.createElement("canvas");
  canvas.width = maxSize;
  canvas.height = maxSize;

  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);

  // Compress until under size limit
  let quality = initialQuality;
  let blob;

  do {
    blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    quality -= qualityStep;
  } while (blob && blob.size > maxBytes && quality >= minQuality);

  if (!blob) throw new Error("Image compression failed");

  return URL.createObjectURL(blob);
}

if ("mediaSession" in navigator) {
  navigator.mediaSession.setActionHandler("play", () => {
    if (!settings.isPlayingMusic) togglePlayPause();
  });

  navigator.mediaSession.setActionHandler("pause", () => {
    if (settings.isPlayingMusic) togglePlayPause();
  });

  navigator.mediaSession.setActionHandler("previoustrack", () => {
    playPrevious();
  });

  navigator.mediaSession.setActionHandler("nexttrack", () => {
    playNext();
  });

  // Optional: seek handlers
  navigator.mediaSession.setActionHandler("seekbackward", (details) => {
    audioPlayer.currentTime = Math.max(
      audioPlayer.currentTime - (details.seekOffset || 10),
      0,
    );
  });

  navigator.mediaSession.setActionHandler("seekforward", (details) => {
    audioPlayer.currentTime = Math.min(
      audioPlayer.currentTime + (details.seekOffset || 10),
      audioPlayer.duration,
    );
  });

  navigator.mediaSession.setActionHandler("seekto", (details) => {
    if (details.fastSeek && "fastSeek" in audioPlayer) {
      audioPlayer.fastSeek(details.seekTime);
      return;
    }
    audioPlayer.currentTime = details.seekTime;
  });
}

function setPlaybackState(isPlaying, persist = true) {
  settings.isPlayingMusic = Boolean(isPlaying);
  playPauseButton.textContent = settings.isPlayingMusic ? "⏸" : "▶";

  if (persist && typeof saveSettings === "function") {
    void saveSettings();
  }

  return settings.isPlayingMusic;
}

// Toggle play/pause
async function togglePlayPause() {
  if (settings.isPlayingMusic) {
    audioPlayer.pause();
    return setPlaybackState(false);
  }

  if (settings.currentTrackIndex === -1 || !audioPlayer.src) {
    await playRandomSong();
    return settings.isPlayingMusic;
  }

  try {
    if (audioCtx && audioCtx.state === "suspended") {
      await audioCtx.resume();
    }
    await audioPlayer.play();
  } catch (error) {
    console.error("Playback error:", error);
    return false;
  }

  return setPlaybackState(true);
}

// Play previous track (uses history stack)
async function playPrevious() {
  if (settings.previousTracks.length === 0) return false;
  const prev = settings.previousTracks.pop();
  if (!prev || !prev.album || prev.index == null) return false;

  await playTrack(prev.index, prev.album, { pushPrev: false });
  return true;
}

// Play next track (uses upcoming queue; random fallback)
async function playNext() {
  if (settings.nextTracks.length > 0) {
    const { album, index } = settings.nextTracks.shift();
    await playTrack(index, album, { pushPrev: true });
    return true;
  }

  await playRandomSong();
  return true;
}

window.handlePlayerCommand = async function handlePlayerCommand(command) {
  switch (command) {
    case "toggle-playpause":
      return togglePlayPause();
    case "next":
      return playNext();
    case "prev":
      return playPrevious();
    default:
      console.warn("Unknown player command:", command);
      return false;
  }
};

// ---------- NEW QUEUE/STACK HELPERS ----------
function setNextTracksFromAlbum(album, startIndex) {
  // Build the upcoming queue as all tracks after the selected index
  settings.nextTracks = [];
  if (!album || !getAlbumTrackCount(album)) return;
  for (let i = startIndex + 1; i < getAlbumTrackCount(album); i++) {
    settings.nextTracks.push({ album: getCompressedInfo(album), index: i });
  }
}

// When user changes slider
let hasReachedEndOfProgressBar = false;
function seek() {
  if (audioPlayer.src) {
    try {
      if (progressBar.value >= 0.95 && settings.isPlayingMusic) {
        togglePlayPause();
        hasReachedEndOfProgressBar = true;
      } else if (hasReachedEndOfProgressBar && progressBar.value < 0.95) {
        settings.isPlayingMusic = false;
        hasReachedEndOfProgressBar = false;
        togglePlayPause();
      }

      audioPlayer.currentTime = progressBar.value * audioPlayer.duration;
    } catch (error) {
      // something went REALLY WRONG
      progressBar.value = 0; // put slider in the start
    }
  } else {
    progressBar.value = 0; // no music being played
  }
}

function unseek() {
  if (hasReachedEndOfProgressBar) {
    settings.isPlayingMusic = false;
    hasReachedEndOfProgressBar = false;
    togglePlayPause();
  }
}

// Toggle mute
function toggleMute() {
  audioPlayer.muted = !audioPlayer.muted;
  updateVolumeIcon();
}

function getAudioVolumeFromLinear(linearVolume, minDb = -60) {
  const clamped = Math.max(0, Math.min(1, Number(linearVolume) || 0));
  if (clamped <= 0) return 0;

  const db = (clamped - 1) * Math.abs(minDb);
  return Math.max(0, Math.min(1, dbToLinear(db)));
}

// Set volume
function setVolume() {
  const linearVolume = Math.max(
    0,
    Math.min(1, parseFloat(volumeSlider.value) || 0),
  );
  audioPlayer.volume = getAudioVolumeFromLinear(linearVolume);
  settings.volume = linearVolume;
  updateVolumeIcon();
}

function updateVolumeIcon() {
  const icons = ["Mute", "None", "Low", "Normal", "High"];
  icons.forEach((icon) => {
    const el = document.getElementById(`volumeIcon${icon}`);
    el.classList.remove("visible");
    el.classList.add("hidden");
  });

  let activeIcon = "Mute";
  if (!audioPlayer.muted) {
    const value = +volumeSlider.value;
    if (value === 0) activeIcon = "None";
    else if (value <= 0.3) activeIcon = "Low";
    else if (value <= 0.7) activeIcon = "Normal";
    else activeIcon = "High";
  }

  const activeEl = document.getElementById(`volumeIcon${activeIcon}`);
  activeEl.classList.add("visible");
  activeEl.classList.remove("hidden");
}

function addVolume(plus) {
  // Convert slider value (string) to number
  let newVal = parseFloat(volumeSlider.value) + parseFloat(plus);

  // Clamp between 0 and 1
  newVal = Math.max(0, Math.min(1, newVal));

  volumeSlider.value = newVal;
  setVolume();
  sController.updateSlider(volumeSlider);
}

function addProgress(plus) {
  // Convert slider value (string) to number
  audioPlayer.currentTime += plus;
  progressBar.value = audioPlayer.currentTime / audioPlayer.duration;
  sController.updateSlider(progressBar);
}

function getAudioSource(id = "") {
  audioSources = document.querySelectorAll(".audio-source");
  organizedAudioSources = [null, null, null];
  for (let i = 0; i < audioSources.length; ++i) {
    const src = audioSources[i];
    switch (src.id) {
      case "prev":
        organizedAudioSources[0] = src;
        break;
      case "curr":
        organizedAudioSources[1] = src;
        addEventListeners = true;
        break;
      case "next":
        organizedAudioSources[2] = src;
        break;
    }
  }
  audioSources = organizedAudioSources;

  switch (id) {
    case 0:
    case "prev":
      return audioSources[0];
    case 1:
    case "curr":
      return audioSources[1];
    case 2:
    case "next":
      return audioSources[2];
    default:
      return audioSources;
  }
}

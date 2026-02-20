import {
  Camera,
  Download,
  FolderOpen,
  Ghost,
  Grid3X3,
  Image as ImageIcon,
  MoreVertical,
  Play,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  addFrame,
  createProject,
  deleteFrame,
  getProjectFrames,
  loadState,
  persistState,
  updateProject,
} from "./db";
import type { Frame, Project } from "./types";

type FrameView = Frame & {
  url: string;
};

const sortProjects = (items: Project[]) =>
  [...items].sort((a, b) => b.updatedAt - a.updatedAt);

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

const pickSupportedMimeType = (): string | null => {
  if (typeof MediaRecorder === "undefined") {
    return null;
  }

  const options = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
    "video/mp4",
  ];
  return (
    options.find((option) => MediaRecorder.isTypeSupported(option)) ?? null
  );
};

const blobToImage = (blob: Blob) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(blob);
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Image decode failed"));
    };
    image.src = objectUrl;
  });

function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [frames, setFrames] = useState<FrameView[]>([]);
  const [newProjectName, setNewProjectName] = useState("");
  const [captureError, setCaptureError] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [currentFrameIndex, setCurrentFrameIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [showSliders, setShowSliders] = useState(false);
  const [isFrameFocusMode, setIsFrameFocusMode] = useState(false);
  const [mobilePhotoOnlyControls, setMobilePhotoOnlyControls] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationRef = useRef<number | null>(null);
  const frameUrlsRef = useRef<Set<string>>(new Set());

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  const selectedFrame = frames[currentFrameIndex] ?? null;
  const onionSkinFrameUrl = selectedFrame?.url ?? null;
  const stageHeightClass = showSliders
    ? "h-[30dvh] sm:h-[42dvh]"
    : "h-[36dvh] sm:h-[50dvh]";

  useEffect(() => {
    let active = true;
    const init = async () => {
      const state = await loadState();
      if (!active) {
        return;
      }
      setProjects(sortProjects(state.projects));
      setSelectedProjectId(state.selectedProjectId);
      setLoading(false);
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (loading) {
      return;
    }
    void persistState({ projects, selectedProjectId });
  }, [loading, projects, selectedProjectId]);

  useEffect(() => {
    let active = true;
    if (!selectedProjectId) {
      setFrames([]);
      setCurrentFrameIndex(0);
      return;
    }

    const refreshFrames = async () => {
      const frameRows = await getProjectFrames(selectedProjectId);
      if (!active) {
        return;
      }
      const nextFrames = frameRows.map((frame) => ({
        ...frame,
        url: URL.createObjectURL(frame.blob),
      }));
      setFrames(nextFrames);
      setCurrentFrameIndex((index) =>
        Math.min(index, Math.max(0, nextFrames.length - 1)),
      );
    };

    void refreshFrames();

    return () => {
      active = false;
    };
  }, [selectedProjectId]);

  useEffect(() => {
    const previousUrls = frameUrlsRef.current;
    const nextUrls = new Set(frames.map((frame) => frame.url));

    previousUrls.forEach((url) => {
      if (!nextUrls.has(url)) {
        URL.revokeObjectURL(url);
      }
    });

    frameUrlsRef.current = nextUrls;
  }, [frames]);

  useEffect(
    () => () => {
      frameUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      frameUrlsRef.current.clear();
    },
    [],
  );

  useEffect(() => {
    let active = true;

    const setupCamera = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCaptureError("");
      } catch {
        setCaptureError(
          "Could not access camera. Allow camera access to capture frames.",
        );
      }
    };

    void setupCamera();

    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isPlaying || frames.length === 0 || !previewCanvasRef.current) {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
      return;
    }

    const fps = selectedProject?.fps ?? 12;
    const frameDuration = 1000 / fps;
    let lastFrameAt = performance.now();
    let playIndex = 0;

    const drawFrame = () => {
      const canvas = previewCanvasRef.current;
      if (!canvas) {
        return;
      }
      const context = canvas.getContext("2d");
      if (!context) {
        return;
      }

      const image = new Image();
      image.src = frames[playIndex].url;
      image.onload = () => {
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
      };
    };

    const loop = (now: number) => {
      if (now - lastFrameAt >= frameDuration) {
        drawFrame();
        playIndex = (playIndex + 1) % frames.length;
        lastFrameAt = now;
      }
      animationRef.current = requestAnimationFrame(loop);
    };

    drawFrame();
    animationRef.current = requestAnimationFrame(loop);

    return () => {
      if (animationRef.current !== null) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [frames, isPlaying, selectedProject?.fps]);

  const upsertProjectLocally = (nextProject: Project) => {
    setProjects((current) =>
      sortProjects(
        current.map((project) =>
          project.id === nextProject.id ? nextProject : project,
        ),
      ),
    );
  };

  const handleCreateProject = async () => {
    const project = await createProject({ name: newProjectName });
    setProjects((current) => sortProjects([project, ...current]));
    setSelectedProjectId(project.id);
    setNewProjectName("");
  };

  const handleCaptureFrame = async () => {
    if (!selectedProject) {
      setCaptureError("Create or select a project first.");
      return;
    }

    const video = videoRef.current;
    const captureCanvas = captureCanvasRef.current;

    if (
      !video ||
      !captureCanvas ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      setCaptureError("Camera is not ready yet.");
      return;
    }

    const context = captureCanvas.getContext("2d");
    if (!context) {
      setCaptureError("Could not initialize capture context.");
      return;
    }

    captureCanvas.width = video.videoWidth;
    captureCanvas.height = video.videoHeight;
    context.drawImage(video, 0, 0, captureCanvas.width, captureCanvas.height);

    const blob = await new Promise<Blob | null>((resolve) => {
      captureCanvas.toBlob(resolve, "image/jpeg", 0.95);
    });

    if (!blob) {
      setCaptureError("Could not create frame image.");
      return;
    }

    const nextFrame = await addFrame({
      projectId: selectedProject.id,
      blob,
      width: captureCanvas.width,
      height: captureCanvas.height,
    });

    const nextProject: Project = {
      ...selectedProject,
      nextFrameOrder: selectedProject.nextFrameOrder + 1,
      width: selectedProject.width ?? captureCanvas.width,
      height: selectedProject.height ?? captureCanvas.height,
      updatedAt: Date.now(),
    };

    upsertProjectLocally(nextProject);
    setFrames((current) => {
      const created = {
        ...nextFrame,
        url: URL.createObjectURL(nextFrame.blob),
      };
      const merged = [...current, created];
      setCurrentFrameIndex(merged.length - 1);
      return merged;
    });
    setCaptureError("");
  };

  const handleDeleteFrame = async (frameId: string) => {
    const frame = frames.find((item) => item.id === frameId);
    if (!frame) {
      return;
    }

    await deleteFrame(frame.id);
    URL.revokeObjectURL(frame.url);
    setFrames((current) => {
      const removedIndex = current.findIndex((item) => item.id === frameId);
      if (removedIndex === -1) {
        return current;
      }
      const next = current.filter((item) => item.id !== frameId);
      setCurrentFrameIndex((index) =>
        index > removedIndex
          ? index - 1
          : Math.min(index, Math.max(0, next.length - 1)),
      );
      return next;
    });
  };

  const handleProjectSetting = async <K extends keyof Project>(
    key: K,
    value: Project[K],
  ) => {
    if (!selectedProject) {
      return;
    }
    const nextProject: Project = {
      ...selectedProject,
      [key]: value,
      updatedAt: Date.now(),
    };
    await updateProject(nextProject);
    upsertProjectLocally(nextProject);
  };

  const handleExportMovie = async () => {
    if (!selectedProject || frames.length === 0 || isExporting) {
      return;
    }

    const mimeType = pickSupportedMimeType();
    if (!mimeType) {
      setCaptureError(
        "Video export is not supported in this browser. Try the latest Chrome or Safari.",
      );
      return;
    }

    const width = selectedProject.width ?? 1280;
    const height = selectedProject.height ?? 720;
    const fps = selectedProject.fps;
    const frameDuration = 1000 / fps;
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = width;
    exportCanvas.height = height;
    const context = exportCanvas.getContext("2d");

    if (!context) {
      setCaptureError("Could not prepare export renderer.");
      return;
    }

    const stream = exportCanvas.captureStream(fps);
    const tracks = stream.getTracks();
    const chunks: BlobPart[] = [];

    setIsExporting(true);

    try {
      const recorder = new MediaRecorder(stream, { mimeType });

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: mimeType }));
        };
      });

      const images = await Promise.all(
        frames.map((frame) => blobToImage(frame.blob)),
      );
      recorder.start();

      for (const image of images) {
        context.clearRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
        await sleep(frameDuration);
      }

      await sleep(frameDuration);
      recorder.stop();

      const videoBlob = await done;
      const extension = mimeType.includes("mp4") ? "mp4" : "webm";
      const url = URL.createObjectURL(videoBlob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${selectedProject.name.replace(/[^a-z0-9_-]/gi, "_").toLowerCase() || "movie"}.${extension}`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setCaptureError("");
    } catch {
      setCaptureError(
        "Video export failed. Try reducing resolution or number of frames.",
      );
    } finally {
      tracks.forEach((track) => track.stop());
      setIsExporting(false);
    }
  };

  return (
    <div className="h-dvh overflow-hidden bg-zinc-950 text-zinc-100">
      <div className="mx-auto flex h-full w-full max-w-6xl flex-col p-0 sm:p-3">
        <main className="relative flex h-full min-h-0 flex-1 flex-col gap-2 sm:gap-3">
          <details className="absolute right-1 top-1 z-[70] sm:right-2 sm:top-2">
            <summary className="hide-marker flex h-10 w-10 list-none items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700">
              <MoreVertical className="h-5 w-5" />
            </summary>
            <div className="absolute right-0 top-12 z-[60] w-72 rounded-xl border border-zinc-700 bg-zinc-900 p-3 shadow-2xl">
              <p className="mb-3 truncate text-sm font-semibold text-zinc-100">
                {selectedProject?.name ?? "No project selected"}
              </p>

              <div className="mb-3 space-y-2">
                <label className="flex items-center gap-2 text-xs uppercase tracking-wide text-zinc-400">
                  <FolderOpen className="h-4 w-4" />
                  Switch project
                </label>
                <select
                  value={selectedProjectId ?? ""}
                  onChange={(event) =>
                    setSelectedProjectId(event.target.value || null)
                  }
                  className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-2 text-sm text-zinc-100"
                >
                  {!projects.length && <option value="">No projects</option>}
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mb-3 space-y-2">
                <label className="flex items-center gap-2 text-xs uppercase tracking-wide text-zinc-400">
                  <Camera className="h-4 w-4" />
                  New project
                </label>
                <div className="flex gap-2">
                  <input
                    value={newProjectName}
                    onChange={(event) => setNewProjectName(event.target.value)}
                    placeholder="Project name"
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-2 py-2 text-sm text-zinc-100 placeholder:text-zinc-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateProject()}
                    className="rounded-lg bg-zinc-100 px-3 text-sm font-semibold text-zinc-900 hover:bg-white"
                  >
                    Add
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleExportMovie()}
                disabled={!frames.length || isExporting}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-600 bg-zinc-800 px-3 py-2 text-sm font-medium disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {isExporting ? "Exporting..." : "Export video"}
              </button>
            </div>
          </details>

          <section className="relative flex-none overflow-hidden">
            <div
              className={`${stageHeightClass} relative flex items-center justify-center `}
            >
              <div className="relative h-full aspect-video max-w-full overflow-hidden bg-black">
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className={
                    isPlaying || isFrameFocusMode
                      ? "hidden"
                      : "absolute inset-0 h-full w-full object-cover"
                  }
                />

                {!isPlaying &&
                  !isFrameFocusMode &&
                  selectedProject?.ghostEnabled &&
                  onionSkinFrameUrl && (
                    <img
                      src={onionSkinFrameUrl}
                      style={{ opacity: selectedProject.onionOpacity / 100 }}
                      className="absolute inset-0 h-full w-full object-cover"
                      alt="Previous frame"
                    />
                  )}

                {!isPlaying &&
                  !isFrameFocusMode &&
                  selectedProject?.gridEnabled && (
                    <div className="pointer-events-none absolute inset-0">
                      <span className="absolute bottom-0 left-1/3 top-0 w-px bg-white/45" />
                      <span className="absolute bottom-0 left-2/3 top-0 w-px bg-white/45" />
                      <span className="absolute left-0 right-0 top-1/3 h-px bg-white/45" />
                      <span className="absolute left-0 right-0 top-2/3 h-px bg-white/45" />
                    </div>
                  )}

                <canvas
                  ref={previewCanvasRef}
                  className={
                    isPlaying
                      ? "absolute inset-0 h-full w-full bg-black object-contain"
                      : "hidden"
                  }
                />

                {!isPlaying && isFrameFocusMode && selectedFrame && (
                  <img
                    src={selectedFrame.url}
                    alt="Selected frame"
                    className="absolute inset-0 h-full w-full object-contain"
                  />
                )}
              </div>
            </div>

            <canvas ref={captureCanvasRef} className="hidden" />

            <button
              type="button"
              onClick={() => setMobilePhotoOnlyControls((value) => !value)}
              className={
                mobilePhotoOnlyControls
                  ? "absolute left-2 top-2 z-30 rounded-md border border-amber-400 bg-amber-400/20 px-2 py-1 text-[11px] font-medium text-amber-200 lg:hidden"
                  : "absolute left-2 top-2 z-30 rounded-md border border-zinc-700 bg-zinc-900/80 px-2 py-1 text-[11px] font-medium text-zinc-200 lg:hidden"
              }
            >
              {mobilePhotoOnlyControls ? "Photo only: on" : "Photo only"}
            </button>

            <div
              className={
                mobilePhotoOnlyControls
                  ? "absolute bottom-2 right-2 flex items-center rounded-full border border-zinc-700 bg-zinc-900/85 px-2 py-2 backdrop-blur lg:bottom-2 lg:left-1/2 lg:right-auto lg:-translate-x-1/2"
                  : "absolute bottom-2 right-2 flex items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900/85 px-3 py-2 backdrop-blur lg:left-1/2 lg:right-auto lg:-translate-x-1/2"
              }
            >
              {!mobilePhotoOnlyControls && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      void handleProjectSetting(
                        "ghostEnabled",
                        !selectedProject?.ghostEnabled,
                      )
                    }
                    disabled={!selectedProject}
                    className={
                      selectedProject?.ghostEnabled
                        ? "flex h-9 w-9 items-center justify-center rounded-full bg-emerald-500 text-zinc-950"
                        : "flex h-9 w-9 items-center justify-center rounded-full bg-zinc-800 text-zinc-100"
                    }
                    aria-label="Toggle ghost"
                  >
                    <Ghost className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void handleProjectSetting(
                        "gridEnabled",
                        !selectedProject?.gridEnabled,
                      )
                    }
                    disabled={!selectedProject}
                    className={
                      selectedProject?.gridEnabled
                        ? "flex h-9 w-9 items-center justify-center rounded-full bg-sky-500 text-zinc-950"
                        : "flex h-9 w-9 items-center justify-center rounded-full bg-zinc-800 text-zinc-100"
                    }
                    aria-label="Toggle grid"
                  >
                    <Grid3X3 className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSliders((value) => !value)}
                    disabled={!selectedProject}
                    className={
                      showSliders
                        ? "flex h-9 w-9 items-center justify-center rounded-full bg-violet-500 text-zinc-950"
                        : "flex h-9 w-9 items-center justify-center rounded-full bg-zinc-800 text-zinc-100"
                    }
                    aria-label="Show timing controls"
                  >
                    <SlidersHorizontal className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsFrameFocusMode((value) => !value)}
                    className={
                      isFrameFocusMode
                        ? "flex h-9 w-9 items-center justify-center rounded-full bg-amber-400 text-zinc-950"
                        : "flex h-9 w-9 items-center justify-center rounded-full bg-zinc-800 text-zinc-100"
                    }
                    aria-label="Toggle frame focus mode"
                  >
                    <ImageIcon className="h-4 w-4" />
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => void handleCaptureFrame()}
                disabled={isPlaying || isFrameFocusMode || !selectedProject}
                className="flex h-12 w-12 items-center justify-center rounded-full border-4 border-zinc-700 bg-amber-500 text-zinc-950 disabled:opacity-40"
                aria-label="Capture frame"
              >
                <Camera className="h-5 w-5" />
              </button>
            </div>
          </section>

          {showSliders && selectedProject && (
            <section className="grid flex-none gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-2 sm:grid-cols-2 sm:p-3">
              <label className="block text-xs uppercase tracking-wide text-zinc-400">
                FPS: {selectedProject.fps}
                <input
                  type="range"
                  min={1}
                  max={30}
                  value={selectedProject.fps}
                  onChange={(event) =>
                    void handleProjectSetting("fps", Number(event.target.value))
                  }
                  className="mt-2 w-full"
                />
              </label>

              <label className="block text-xs uppercase tracking-wide text-zinc-400">
                Onion: {selectedProject.onionOpacity}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={selectedProject.onionOpacity}
                  onChange={(event) =>
                    void handleProjectSetting(
                      "onionOpacity",
                      Number(event.target.value),
                    )
                  }
                  className="mt-2 w-full"
                />
              </label>
            </section>
          )}

          {captureError && (
            <p className="rounded-lg border border-red-900/70 bg-red-950/40 px-3 py-2 text-sm text-red-300">
              {captureError}
            </p>
          )}

          {loading && (
            <p className="text-sm text-zinc-400">Loading projects...</p>
          )}

          {!selectedProject && !loading && (
            <p className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-300">
              Open the menu to create a project and start capturing frames.
            </p>
          )}

          <section className="flex min-h-0 flex-col rounded-none border-y border-zinc-800 bg-zinc-900 p-1.5 sm:rounded-xl sm:border sm:p-2">
            <div className="mb-2 flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => setIsPlaying((value) => !value)}
                disabled={!frames.length}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-900 disabled:opacity-40"
                aria-label={isPlaying ? "Stop playback" : "Play movie"}
              >
                {isPlaying ? (
                  <Square className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </button>
              <p className="text-xs text-zinc-500">
                {frames.length} frames
                {selectedProject ? ` · ${selectedProject.fps} FPS` : ""}
              </p>
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {frames.map((frame, index) => (
                <div
                  key={frame.id}
                  className="relative min-w-[68px] sm:min-w-20"
                >
                  <button
                    type="button"
                    onClick={() => setCurrentFrameIndex(index)}
                    className={
                      index === currentFrameIndex
                        ? "w-full overflow-hidden rounded-md border-2 border-amber-400 sm:rounded-lg"
                        : "w-full overflow-hidden rounded-md border-2 border-zinc-700 sm:rounded-lg"
                    }
                  >
                    <img
                      src={frame.url}
                      alt={`Frame ${index + 1}`}
                      className="h-14 w-[68px] object-cover sm:h-16 sm:w-20"
                    />
                    <span className="block bg-zinc-950 px-1 py-0.5 text-[10px] text-zinc-300">
                      #{index + 1}
                    </span>
                  </button>

                  {index === currentFrameIndex && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteFrame(frame.id)}
                      className="absolute right-1 top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950 text-zinc-200 shadow-md"
                      aria-label={`Delete frame ${index + 1}`}
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
              ))}

              {!frames.length && (
                <div className="flex h-20 min-w-40 items-center justify-center rounded-lg border border-dashed border-zinc-700 text-sm text-zinc-500">
                  No frames yet
                </div>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export default App;

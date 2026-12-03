import {
  MutableRefObject,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Hls, { HlsConfig } from "hls.js";
import { isDesktop, isMobile } from "react-device-detect";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import VideoControls from "./VideoControls";
import { VideoResolutionType } from "@/types/live";
import useSWR from "swr";
import { FrigateConfig } from "@/types/frigateConfig";
import { AxiosResponse } from "axios";
import { toast } from "sonner";
import { useOverlayState } from "@/hooks/use-overlay-state";
import { useUserPersistence } from "@/hooks/use-user-persistence";
import { cn } from "@/lib/utils";
import { ASPECT_VERTICAL_LAYOUT, RecordingPlayerError } from "@/types/record";
import { useTranslation } from "react-i18next";
import ObjectTrackOverlay from "@/components/overlay/ObjectTrackOverlay";
import { useIsAdmin } from "@/hooks/use-is-admin";

// Android native hls does not seek correctly
const USE_NATIVE_HLS = false;
const HLS_MIME_TYPE = "application/vnd.apple.mpegurl" as const;
const DEFAULT_MAX_BUFFER_LENGTH_S = 10;
const unsupportedErrorCodes: number[] = [
  MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED,
  MediaError.MEDIA_ERR_DECODE,
];

export interface HlsSource {
  playlist: string;
  startPosition?: number;
}

type HlsVideoPlayerProps = {
  videoRef: MutableRefObject<HTMLVideoElement | null>;
  containerRef?: React.MutableRefObject<HTMLDivElement | null>;
  visible: boolean;
  currentSource: HlsSource;
  hotKeys: boolean;
  supportsFullscreen: boolean;
  fullscreen: boolean;
  controlsActive?: boolean;
  compactControls?: boolean;
  onActivateControls?: () => void;
  frigateControls?: boolean;
  inpointOffset?: number;
  onClipEnded?: (currentTime: number) => void;
  onPlayerLoaded?: () => void;
  onTimeUpdate?: (time: number) => void;
  onPlaying?: () => void;
  onPlayStateChange?: (playing: boolean) => void;
  onSeekRelative?: (diff: number) => void;
  onPlaybackRateChange?: (rate: number) => void;
  onSeekToTime?: (timestamp: number, play?: boolean) => void;
  setFullResolution?: React.Dispatch<React.SetStateAction<VideoResolutionType>>;
  onUploadFrame?: (playTime: number) => Promise<AxiosResponse> | undefined;
  toggleFullscreen?: () => void;
  onError?: (error: RecordingPlayerError) => void;
  onStallStart?: () => void;
  onStallEnd?: () => void;
  onSeekStart?: () => void;
  onBandwidthSample?: (estimateBps: number, levelBitrateBps?: number) => void;
  onFatalNetworkError?: () => boolean;
  onFatalCodecError?: () => boolean;
  initialBandwidthEstimate?: number;
  bufferLength?: number;
  isDetailMode?: boolean;
  camera?: string;
  currentTimeOverride?: number;
  transformedOverlay?: ReactNode;
};

export default function HlsVideoPlayer({
  videoRef,
  containerRef,
  visible,
  currentSource,
  hotKeys,
  supportsFullscreen,
  fullscreen,
  controlsActive = true,
  compactControls = false,
  onActivateControls,
  frigateControls = true,
  inpointOffset = 0,
  onClipEnded,
  onPlayerLoaded,
  onTimeUpdate,
  onPlaying,
  onPlayStateChange,
  onSeekRelative,
  onPlaybackRateChange,
  onSeekToTime,
  setFullResolution,
  onUploadFrame,
  toggleFullscreen,
  onError,
  onStallStart,
  onStallEnd,
  onSeekStart,
  onBandwidthSample,
  onFatalNetworkError,
  onFatalCodecError,
  initialBandwidthEstimate,
  bufferLength,
  isDetailMode = false,
  camera,
  currentTimeOverride,
  transformedOverlay,
}: HlsVideoPlayerProps) {
  const { t } = useTranslation("components/player");
  const { data: config } = useSWR<FrigateConfig>("config");
  const isAdmin = useIsAdmin();

  // for detail stream context in History
  const currentTime = currentTimeOverride;

  // playback

  const hlsRef = useRef<Hls>(undefined);
  // kept in a ref so changing callback identities do not recreate the
  // Hls instance; the setup effect must only re-run on source changes
  const qualitySignalsRef = useRef({
    onStallStart,
    onStallEnd,
    onSeekStart,
    onBandwidthSample,
    onFatalNetworkError,
    onFatalCodecError,
    initialBandwidthEstimate,
  });
  // must resolve before the first render: a mount-effect flip would run
  // the first source effect in native mode, briefly handing iOS a native
  // HLS src that hls.js then tears away mid-load
  const [useHlsCompat, setUseHlsCompat] = useState(() => {
    if (
      USE_NATIVE_HLS &&
      document.createElement("video").canPlayType(HLS_MIME_TYPE)
    ) {
      return false;
    }
    return Hls.isSupported();
  });
  const [loadedMetadata, setLoadedMetadata] = useState(false);
  const [bufferTimeout, setBufferTimeout] = useState<NodeJS.Timeout>();
  // native HLS playback has no MSE, so it recovers from pipeline errors
  // by reloading the source; one attempt per source
  const nativeRetryRef = useRef(0);
  // a ref rather than an effect-scoped counter so the element error
  // handler can hold its toast while a recovery is still possible
  const mediaRecoveryBudgetRef = useRef(0);
  // hls.js and the element can both report one failure, so each source
  // toasts at most once
  const failureReportedRef = useRef(false);

  const reportPlaybackFailure = useCallback(
    (code: number, message: string) => {
      if (failureReportedRef.current) {
        return;
      }

      failureReportedRef.current = true;
      toast.error(t("toast.error.playRecordingsFailed", { code, message }), {
        position: "top-center",
      });
    },
    [t],
  );
  const reportPlaybackFailureRef = useRef(reportPlaybackFailure);

  useEffect(() => {
    reportPlaybackFailureRef.current = reportPlaybackFailure;
  }, [reportPlaybackFailure]);

  // a quality switch changes the buffer length a commit before the new
  // source arrives, so it updates the live instance instead of rebuilding
  // it on the outgoing playlist
  const bufferLengthRef = useRef(bufferLength);

  useEffect(() => {
    bufferLengthRef.current = bufferLength;

    if (hlsRef.current) {
      hlsRef.current.config.maxBufferLength =
        bufferLength ?? DEFAULT_MAX_BUFFER_LENGTH_S;
    }
  }, [bufferLength]);

  const applyVideoDimensions = useCallback(
    (width: number, height: number) => {
      if (setFullResolution) {
        setFullResolution({ width, height });
      }
      setVideoDimensions({ width, height });
      if (height > 0) {
        setTallCamera(width / height < ASPECT_VERTICAL_LAYOUT);
      }
    },
    [setFullResolution],
  );

  const handleLoadedMetadata = useCallback(() => {
    setLoadedMetadata(true);
    if (!videoRef.current) {
      return;
    }

    const width = videoRef.current.videoWidth;
    const height = videoRef.current.videoHeight;

    // iOS Safari occasionally reports 0x0 for videoWidth/videoHeight
    // Poll with requestAnimationFrame until dimensions become available (or timeout).
    if (width > 0 && height > 0) {
      applyVideoDimensions(width, height);
      return;
    }

    let attempts = 0;
    const maxAttempts = 120; // ~2 seconds at 60fps
    const tryGetDims = () => {
      if (!videoRef.current) return;
      const w = videoRef.current.videoWidth;
      const h = videoRef.current.videoHeight;
      if (w > 0 && h > 0) {
        applyVideoDimensions(w, h);
        return;
      }
      if (attempts < maxAttempts) {
        attempts += 1;
        requestAnimationFrame(tryGetDims);
      }
    };
    requestAnimationFrame(tryGetDims);
  }, [videoRef, applyVideoDimensions]);

  useEffect(() => {
    qualitySignalsRef.current = {
      onStallStart,
      onStallEnd,
      onSeekStart,
      onBandwidthSample,
      onFatalNetworkError,
      onFatalCodecError,
      initialBandwidthEstimate,
    };
  }, [
    onStallStart,
    onStallEnd,
    onSeekStart,
    onBandwidthSample,
    onFatalNetworkError,
    onFatalCodecError,
    initialBandwidthEstimate,
  ]);

  useEffect(() => {
    if (!videoRef.current) {
      return;
    }

    // loadedMetadata is intentionally NOT reset here: on a source swap
    // the element already holds a decoded frame, and keeping it visible
    // bridges the gap while the new source loads
    const currentPlaybackRate = videoRef.current.playbackRate;
    failureReportedRef.current = false;

    if (!useHlsCompat) {
      nativeRetryRef.current = 0;
      mediaRecoveryBudgetRef.current = 0;
      videoRef.current.src = currentSource.playlist;
      videoRef.current.load();
      return;
    }

    // Base HLS configuration
    const hlsConfig: Partial<HlsConfig> = {
      maxBufferLength: bufferLengthRef.current ?? DEFAULT_MAX_BUFFER_LENGTH_S,
      maxBufferSize: 20 * 1000 * 1000,
      startPosition: currentSource.startPosition,
    };

    // every quality switch and chunk change recreates the instance, so
    // seed it to keep measured throughput across source swaps
    const seedEstimate = qualitySignalsRef.current.initialBandwidthEstimate;
    if (seedEstimate !== undefined && seedEstimate > 0) {
      hlsConfig.abrEwmaDefaultEstimate = seedEstimate;
    }

    const hls = new Hls(hlsConfig);
    hlsRef.current = hls;
    let networkRecoveryAttempts = 0;
    mediaRecoveryBudgetRef.current = 1;
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // prefer a quality downswitch; fall back to restarting loading
          const handled =
            qualitySignalsRef.current.onFatalNetworkError?.() ?? false;
          if (!handled && networkRecoveryAttempts < 2) {
            networkRecoveryAttempts += 1;
            hls.startLoad();
          }
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          // retrying the same codec cannot succeed, so a codec error
          // prefers a quality downswitch over recovery
          const isCodecError =
            data.details ===
              Hls.ErrorDetails.BUFFER_INCOMPATIBLE_CODECS_ERROR ||
            data.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR;
          if (isCodecError) {
            // with no stream to fall back to, the element may never raise
            // an error of its own, so report the failure here
            if (!qualitySignalsRef.current.onFatalCodecError?.()) {
              reportPlaybackFailureRef.current(
                MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED,
                data.details,
              );
            }
            return;
          }
          if (mediaRecoveryBudgetRef.current > 0) {
            mediaRecoveryBudgetRef.current -= 1;
            hls.recoverMediaError();
          }
        }
        return;
      }

      // hls.js reports each stall episode only once, so STALL_RESOLVED
      // below is what closes it
      if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
        qualitySignalsRef.current.onStallStart?.();
      }
    });
    hls.on(Hls.Events.STALL_RESOLVED, () => {
      qualitySignalsRef.current.onStallEnd?.();
    });
    hls.on(Hls.Events.FRAG_LOADED, () => {
      // manifests are single-variant, so the bitrate is always level 0
      qualitySignalsRef.current.onBandwidthSample?.(
        hls.bandwidthEstimate,
        hls.levels?.[0]?.bitrate || undefined,
      );
    });
    hls.attachMedia(videoRef.current);
    hls.loadSource(currentSource.playlist);
    videoRef.current.playbackRate = currentPlaybackRate;

    return () => {
      // we must destroy the hlsRef every time the source changes
      // so that we can create a new HLS instance with startPosition
      // set at the optimal point in time
      if (hlsRef.current) {
        hlsRef.current.destroy();
      }
    };
  }, [videoRef, hlsRef, useHlsCompat, currentSource]);

  // state handling

  const onPlayPause = useCallback(
    (play: boolean) => {
      if (!videoRef.current) {
        return;
      }

      // This callback represents an intentional user action. Native play/pause
      // events are deliberately not propagated because autoplay and buffering
      // on a secondary camera must not change the state of the whole group.
      onPlayStateChange?.(play);

      if (play) {
        void videoRef.current.play();
      } else {
        videoRef.current.pause();
      }
    },
    [onPlayStateChange, videoRef],
  );

  // controls

  const [tallCamera, setTallCamera] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [persistedMuted, setPersistedMuted] = useUserPersistence(
    "hlsPlayerMuted",
    true,
  );
  const [temporaryMuted, setTemporaryMuted] = useState(false);
  const muted = persistedMuted || temporaryMuted;
  const onSetMuted = useCallback(
    (nextMuted: boolean) => {
      setTemporaryMuted(false);
      setPersistedMuted(nextMuted);
    },
    [setPersistedMuted],
  );
  const [volume, setVolume] = useOverlayState("playerVolume", 1.0);
  const [defaultPlaybackRate] = useUserPersistence("playbackRate", 1);
  const [playbackRate, setPlaybackRate] = useOverlayState(
    "playbackRate",
    defaultPlaybackRate ?? 1,
  );
  const [mobileCtrlTimeout, setMobileCtrlTimeout] = useState<NodeJS.Timeout>();
  const [controls, setControls] = useState(isMobile);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1.0);
  const [videoDimensions, setVideoDimensions] = useState<{
    width: number;
    height: number;
  }>({ width: 0, height: 0 });
  const playerAreaRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isMobile || !controlsActive) {
      return;
    }

    setControls(true);
    const timeout = setTimeout(() => setControls(false), 4000);
    setMobileCtrlTimeout(timeout);

    return () => clearTimeout(timeout);
  }, [controlsActive]);

  useEffect(() => {
    if (!isDesktop) {
      return;
    }

    const callback = (e: MouseEvent) => {
      if (!playerAreaRef.current) {
        return;
      }

      const rect = playerAreaRef.current.getBoundingClientRect();

      if (
        e.clientX > rect.left &&
        e.clientX < rect.right &&
        e.clientY > rect.top &&
        e.clientY < rect.bottom
      ) {
        setControls(true);
      } else {
        setControls(controlsOpen);
      }
    };
    window.addEventListener("mousemove", callback);
    return () => {
      window.removeEventListener("mousemove", callback);
    };
  }, [controlsOpen]);

  const getVideoTime = useCallback(() => {
    const currentTime = videoRef.current?.currentTime;

    if (!currentTime) {
      return undefined;
    }

    return currentTime + inpointOffset;
  }, [videoRef, inpointOffset]);

  return (
    <div ref={playerAreaRef} className="relative size-full">
      <TransformWrapper
        minScale={1.0}
        wheel={{ smoothStep: 0.005 }}
        onZoom={(zoom) => setZoomScale(zoom.state.scale)}
        disabled={!frigateControls}
      >
        {frigateControls && (
          <VideoControls
            className={cn(
              "absolute left-1/2 z-50 -translate-x-1/2",
              compactControls
                ? "bottom-2"
                : tallCamera
                  ? "bottom-12"
                  : "bottom-5",
            )}
            video={videoRef.current}
            isPlaying={isPlaying}
            show={
              visible &&
              (isDesktop || controlsActive) &&
              (controls || controlsOpen)
            }
            muted={muted}
            volume={volume}
            features={{
              volume: !compactControls,
              seek: true,
              playbackRate: true,
              plusUpload:
                !compactControls && isAdmin && config?.plus?.enabled == true,
              fullscreen: supportsFullscreen,
            }}
            compact={compactControls}
            setControlsOpen={setControlsOpen}
            setMuted={onSetMuted}
            playbackRate={playbackRate ?? 1}
            hotKeys={hotKeys}
            onPlayPause={onPlayPause}
            onSeek={(diff) => {
              const currentTime = videoRef.current?.currentTime;

              if (!videoRef.current || currentTime == null) {
                return;
              }

              if (onSeekRelative) {
                onSeekRelative(diff);
              } else {
                videoRef.current.currentTime = Math.max(0, currentTime + diff);
              }
            }}
            onSetPlaybackRate={(rate) => {
              setPlaybackRate(rate, true);

              if (videoRef.current) {
                videoRef.current.playbackRate = rate;
              }

              onPlaybackRateChange?.(rate);
            }}
            onUploadFrame={async () => {
              const frameTime = getVideoTime();

              if (frameTime && onUploadFrame) {
                try {
                  const resp = await onUploadFrame(frameTime);

                  if (resp && resp.status == 200) {
                    toast.success(t("toast.success.submittedFrigatePlus"), {
                      position: "top-center",
                    });
                  } else {
                    toast.error(t("toast.error.submitFrigatePlusFailed"), {
                      position: "top-center",
                    });
                  }
                } catch {
                  toast.error(t("toast.error.submitFrigatePlusFailed"), {
                    position: "top-center",
                  });
                }
              }
            }}
            fullscreen={fullscreen}
            toggleFullscreen={toggleFullscreen}
            containerRef={containerRef}
          />
        )}
        <TransformComponent
          wrapperStyle={{
            display: visible ? undefined : "none",
            width: "100%",
            height: "100%",
          }}
          wrapperProps={{
            onClick: isDesktop
              ? undefined
              : () => {
                  onActivateControls?.();
                  setControls(controlsActive ? !controls : true);
                },
          }}
          contentStyle={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div className="relative flex size-full min-h-0 min-w-0 items-center justify-center overflow-hidden">
            {transformedOverlay}
            {isDetailMode &&
              camera &&
              currentTime != null &&
              loadedMetadata &&
              videoDimensions.width > 0 &&
              videoDimensions.height > 0 && (
                <div
                  className={cn(
                    "absolute inset-0 z-50",
                    isDesktop
                      ? "size-full"
                      : "mx-auto flex items-center justify-center portrait:max-h-[50dvh]",
                  )}
                  style={{
                    aspectRatio: `${videoDimensions.width} / ${videoDimensions.height}`,
                  }}
                >
                  <ObjectTrackOverlay
                    key={`overlay-${currentTime}`}
                    camera={camera}
                    showBoundingBoxes={!isPlaying}
                    currentTime={currentTime}
                    videoWidth={videoDimensions.width}
                    videoHeight={videoDimensions.height}
                    className="absolute inset-0 z-10"
                    onSeekToTime={(timestamp, play) => {
                      if (onSeekToTime) {
                        onSeekToTime(timestamp, play);
                      }
                    }}
                  />
                </div>
              )}
            <video
              ref={videoRef}
              className={`size-full rounded-lg bg-black object-contain md:rounded-2xl ${loadedMetadata ? "" : "invisible"} cursor-pointer`}
              preload="auto"
              autoPlay
              controls={!frigateControls}
              playsInline
              muted={muted}
              onClick={
                isDesktop
                  ? () => {
                      if (zoomScale == 1.0) onPlayPause(!isPlaying);
                    }
                  : undefined
              }
              onVolumeChange={() => {
                const video = videoRef.current;
                if (!video) {
                  return;
                }
                setVolume(video.volume, true);
                if (frigateControls) {
                  setTemporaryMuted(video.muted && !persistedMuted);
                } else {
                  setPersistedMuted(video.muted);
                }
              }}
              onPlay={() => {
                setIsPlaying(true);

                if (isMobile) {
                  setControls(true);
                  setMobileCtrlTimeout(
                    setTimeout(() => setControls(false), 4000),
                  );
                }
              }}
              onPlaying={() => {
                qualitySignalsRef.current.onStallEnd?.();
                onPlaying?.();
              }}
              onPause={() => {
                setIsPlaying(false);
                clearTimeout(bufferTimeout);
                qualitySignalsRef.current.onStallEnd?.();

                if (isMobile && mobileCtrlTimeout) {
                  clearTimeout(mobileCtrlTimeout);
                }
              }}
              onSeeking={() => {
                hlsRef.current?.resumeBuffering();
                qualitySignalsRef.current.onSeekStart?.();
              }}
              onWaiting={() => {
                if (videoRef.current?.paused) return;
                qualitySignalsRef.current.onStallStart?.();
                if (onError != undefined) {
                  if (videoRef.current?.paused) {
                    return;
                  }

                  setBufferTimeout(
                    setTimeout(() => {
                      if (
                        document.visibilityState === "visible" &&
                        videoRef.current
                      ) {
                        onError("stalled");
                      }
                    }, 3000),
                  );
                }
              }}
              onProgress={() => {
                if (onError != undefined) {
                  if (videoRef.current?.paused) {
                    return;
                  }

                  if (bufferTimeout) {
                    clearTimeout(bufferTimeout);
                    setBufferTimeout(undefined);
                  }
                }
              }}
              onTimeUpdate={() => {
                if (!onTimeUpdate) {
                  return;
                }

                const frameTime = getVideoTime();

                if (frameTime) {
                  onTimeUpdate(frameTime);
                }
              }}
              onLoadedData={() => {
                onPlayerLoaded?.();
                handleLoadedMetadata();

                if (videoRef.current) {
                  if (playbackRate) {
                    videoRef.current.playbackRate = playbackRate;
                  }

                  if (volume) {
                    videoRef.current.volume = volume;
                  }
                }
              }}
              onEnded={() => {
                if (onClipEnded) {
                  onClipEnded(getVideoTime() ?? 0);
                }
              }}
              onError={(e) => {
                const mediaError = (e.target as HTMLVideoElement).error;

                if (!mediaError) {
                  return;
                }

                // an intentional source swap aborts the in-flight load;
                // that abort is not an error the user can act on
                if (mediaError.code === MediaError.MEDIA_ERR_ABORTED) {
                  return;
                }

                // hold the toast while the fatal handler still has a retry
                // left; a failed recovery raises a second element error
                if (hlsRef.current && mediaRecoveryBudgetRef.current > 0) {
                  return;
                }

                if (!hlsRef.current && videoRef.current) {
                  if (
                    unsupportedErrorCodes.includes(mediaError.code) &&
                    Hls.isSupported()
                  ) {
                    setLoadedMetadata(false);
                    setUseHlsCompat(true);
                    return;
                  }

                  // native pipeline errors around source swaps are usually
                  // transient, and hls.js is no fallback without MSE
                  if (nativeRetryRef.current < 1) {
                    nativeRetryRef.current += 1;
                    videoRef.current.load();
                    return;
                  }
                }

                reportPlaybackFailure(mediaError.code, mediaError.message);
              }}
            />
          </div>
        </TransformComponent>
      </TransformWrapper>
    </div>
  );
}

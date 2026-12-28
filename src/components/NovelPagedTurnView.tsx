import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import MyText from './MyText';
import {
  computePageTurnDuration,
  computePagedDragOffset,
  resolvePagedSwipeAction,
  shouldCaptureHorizontalSwipe,
} from '../utils/pagedGesture';

export interface NovelPagedTurnViewHandle {
  turnPrev: () => void;
  turnNext: () => void;
}

export interface NovelPagedTurnViewProps {
  viewportWidth: number;
  sliceKey: string;
  pageKey: string;
  isLoading: boolean;
  hudVisible: boolean;
  backgroundColor: string;
  textMutedColor: string;
  borderColor: string;
  hasLocalPrev: boolean;
  hasLocalNext: boolean;
  canGoPrevForumPage: boolean;
  canGoNextForumPage: boolean;
  currentPage: number;
  maxPage: number;
  renderPrevSlice: () => React.ReactNode;
  renderCurrentSlice: () => React.ReactNode;
  renderNextSlice: () => React.ReactNode;
  onCommitPrev: () => boolean | void;
  onCommitNext: () => boolean | void;
  onBoundaryPrev: () => void;
  onBoundaryNext: () => void;
  onToggleHud: () => void;
  onDismissHud: () => void;
}

const PageEdgeShadow: React.FC = () => (
  <View pointerEvents="none" style={styles.edgeShadowContainer}>
    <View style={[styles.edgeShadowBand, { width: 3, backgroundColor: 'rgba(0,0,0,0.20)' }]} />
    <View style={[styles.edgeShadowBand, { width: 4, backgroundColor: 'rgba(0,0,0,0.10)' }]} />
    <View style={[styles.edgeShadowBand, { width: 5, backgroundColor: 'rgba(0,0,0,0.04)' }]} />
  </View>
);

const NovelPagedTurnView = forwardRef<NovelPagedTurnViewHandle, NovelPagedTurnViewProps>(
  (props, ref) => {
    const {
      viewportWidth,
      sliceKey,
      pageKey,
      isLoading,
      hudVisible,
      backgroundColor,
      textMutedColor,
      borderColor,
      hasLocalPrev,
      hasLocalNext,
      canGoPrevForumPage,
      canGoNextForumPage,
      currentPage,
      maxPage,
      renderPrevSlice,
      renderCurrentSlice,
      renderNextSlice,
    } = props;

    const pageWidth = Math.max(1, viewportWidth);
    const canGoPrev = hasLocalPrev || canGoPrevForumPage;
    const canGoNext = hasLocalNext || canGoNextForumPage;

    const [loadingDirection, setLoadingDirection] = useState<'prev' | 'next' | null>(null);

    const containerRef = useRef<View>(null);
    const containerOffsetXRef = useRef<number>(0);
    const dragX = useRef(new Animated.Value(0)).current;
    const dragOffsetRef = useRef<number>(0);
    const dragBaseDxRef = useRef<number>(0);
    const didCaptureMoveRef = useRef<boolean>(false);
    const isDraggingRef = useRef<boolean>(false);
    const isAnimatingRef = useRef<boolean>(false);
    const pendingResetRef = useRef<boolean>(false);
    const inFlightTurnRef = useRef<{ direction: 'prev' | 'next'; isLocal: boolean } | null>(null);
    const queuedTurnRef = useRef<'prev' | 'next' | null>(null);
    const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
    const currentScrollRef = useRef<ScrollView>(null);
    const latestPropsRef = useRef<NovelPagedTurnViewProps>(props);
    latestPropsRef.current = props;

    const handleContainerLayout = useCallback(() => {
      containerRef.current?.measureInWindow?.((x) => {
        if (typeof x === 'number' && Number.isFinite(x)) {
          containerOffsetXRef.current = x;
        }
      });
    }, []);

    const resetDragImmediately = useCallback(() => {
      activeAnimRef.current?.stop();
      activeAnimRef.current = null;
      inFlightTurnRef.current = null;
      pendingResetRef.current = false;
      isAnimatingRef.current = false;
      dragOffsetRef.current = 0;
      dragBaseDxRef.current = 0;
      dragX.setValue(0);
      setLoadingDirection((prev) => (prev !== null ? null : prev));
    }, [dragX]);

    const flushInFlightTurn = useCallback((): boolean => {
      const inFlight = inFlightTurnRef.current;
      const p = latestPropsRef.current;
      if (!inFlight || !inFlight.isLocal || p.isLoading) {
        return false;
      }
      activeAnimRef.current?.stop();
      activeAnimRef.current = null;
      inFlightTurnRef.current = null;
      pendingResetRef.current = false;
      isAnimatingRef.current = false;
      dragOffsetRef.current = 0;
      dragX.setValue(0);
      const res = inFlight.direction === 'prev' ? p.onCommitPrev() : p.onCommitNext();
      return res !== false;
    }, [dragX]);

    // Recover if a forum page transition fails or finishes loading without changing pageKey
    useEffect(() => {
      if (isLoading) {
        queuedTurnRef.current = null;
      } else if (pendingResetRef.current) {
        resetDragImmediately();
      }
    }, [isLoading, resetDragImmediately]);

    // Reset any idle offset when viewport width changes (rotation / split-screen resize)
    useEffect(() => {
      if (!isAnimatingRef.current && !isDraggingRef.current) {
        dragOffsetRef.current = 0;
        dragX.setValue(0);
      }
    }, [pageWidth, dragX]);

    useEffect(() => {
      return () => {
        activeAnimRef.current?.stop();
        inFlightTurnRef.current = null;
        queuedTurnRef.current = null;
      };
    }, []);

    const animateTo = useCallback(
      (
        target: number,
        durationMs: number,
        onDone?: (finished: boolean) => void,
      ) => {
        activeAnimRef.current?.stop();
        isAnimatingRef.current = true;
        const anim = Animated.timing(dragX, {
          toValue: target,
          duration: durationMs,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        });
        activeAnimRef.current = anim;
        anim.start(({ finished }) => {
          if (activeAnimRef.current === anim) {
            activeAnimRef.current = null;
          }
          if (finished) {
            dragOffsetRef.current = target;
          }
          onDone?.(finished);
        });
      },
      [dragX],
    );

    const snapBack = useCallback(() => {
      const duration = computePageTurnDuration(
        dragOffsetRef.current,
        0,
        latestPropsRef.current.viewportWidth,
        190,
      );
      animateTo(0, duration, () => {
        isAnimatingRef.current = false;
      });
    }, [animateTo]);

    const commitTurn = useCallback(
      (direction: 'prev' | 'next') => {
        const p = latestPropsRef.current;
        const width = Math.max(1, p.viewportWidth);
        const isLocal = direction === 'prev' ? p.hasLocalPrev : p.hasLocalNext;
        const target = direction === 'prev' ? width : -width;
        const duration = computePageTurnDuration(
          dragOffsetRef.current,
          target,
          width,
          240,
        );
        const token = { direction, isLocal };
        inFlightTurnRef.current = token;
        pendingResetRef.current = true;
        if (!isLocal) {
          setLoadingDirection(direction);
        }
        animateTo(target, duration, (finished) => {
          if (inFlightTurnRef.current !== token) {
            return;
          }
          inFlightTurnRef.current = null;
          if (!finished) {
            pendingResetRef.current = false;
            isAnimatingRef.current = false;
            setLoadingDirection((prev) => (prev !== null ? null : prev));
            return;
          }
          const cur = latestPropsRef.current;
          const stillAvailable =
            direction === 'prev'
              ? cur.hasLocalPrev || cur.canGoPrevForumPage
              : cur.hasLocalNext || cur.canGoNextForumPage;
          if (!stillAvailable) {
            resetDragImmediately();
            if (direction === 'prev') {
              cur.onBoundaryPrev();
            } else {
              cur.onBoundaryNext();
            }
            return;
          }
          const res = direction === 'prev' ? cur.onCommitPrev() : cur.onCommitNext();
          if (res === false) {
            resetDragImmediately();
          }
        });
      },
      [animateTo, resetDragImmediately],
    );

    const requestTurn = useCallback(
      (direction: 'prev' | 'next') => {
        const p = latestPropsRef.current;
        if (p.isLoading) return;
        if (isAnimatingRef.current) {
          if (inFlightTurnRef.current?.isLocal) {
            if (flushInFlightTurn()) {
              queuedTurnRef.current = direction;
            }
          }
          return;
        }
        const avail =
          direction === 'prev'
            ? p.hasLocalPrev || p.canGoPrevForumPage
            : p.hasLocalNext || p.canGoNextForumPage;
        if (avail) {
          commitTurn(direction);
        } else if (direction === 'prev') {
          p.onBoundaryPrev();
        } else {
          p.onBoundaryNext();
        }
      },
      [commitTurn, flushInFlightTurn],
    );

    // Reset drag offset synchronously after React commits the new slice/page
    useLayoutEffect(() => {
      if (pendingResetRef.current) {
        resetDragImmediately();
      }
      if (!isDraggingRef.current) {
        currentScrollRef.current?.scrollTo({ y: 0, animated: false });
      }
      if (
        queuedTurnRef.current &&
        !isDraggingRef.current &&
        !isAnimatingRef.current &&
        !latestPropsRef.current.isLoading
      ) {
        const queued = queuedTurnRef.current;
        queuedTurnRef.current = null;
        requestTurn(queued);
      }
    }, [sliceKey, pageKey, resetDragImmediately, requestTurn]);

    useImperativeHandle(
      ref,
      () => ({
        turnPrev: () => requestTurn('prev'),
        turnNext: () => requestTurn('next'),
      }),
      [requestTurn],
    );

    const handleTap = useCallback(
      (pageX: number) => {
        const p = latestPropsRef.current;
        if (p.hudVisible) {
          p.onDismissHud();
          return;
        }
        if (p.isLoading) {
          return;
        }
        const localX = pageX - containerOffsetXRef.current;
        const ratio = p.viewportWidth > 0 ? localX / p.viewportWidth : 0.5;
        if (ratio < 0.3) {
          requestTurn('prev');
        } else if (ratio > 0.7) {
          requestTurn('next');
        } else {
          if (isAnimatingRef.current && inFlightTurnRef.current?.isLocal) {
            flushInFlightTurn();
          }
          p.onToggleHud();
        }
      },
      [requestTurn, flushInFlightTurn],
    );

    const panResponder = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () => {
            // Catch taps that land on the stationary container after currentLayer slides off-screen
            const p = latestPropsRef.current;
            if (!isAnimatingRef.current || p.hudVisible || p.isLoading) {
              return false;
            }
            didCaptureMoveRef.current = false;
            return true;
          },
          onMoveShouldSetPanResponderCapture: (_evt, gs) => {
            const p = latestPropsRef.current;
            if (p.hudVisible || p.isLoading) {
              return false;
            }
            if (isAnimatingRef.current && !inFlightTurnRef.current?.isLocal) {
              return false;
            }
            const capture = shouldCaptureHorizontalSwipe(gs.dx, gs.dy);
            if (capture) {
              didCaptureMoveRef.current = true;
            }
            return capture;
          },
          onPanResponderGrant: (_evt, gs) => {
            if (!didCaptureMoveRef.current) {
              return;
            }
            isDraggingRef.current = true;
            queuedTurnRef.current = null;
            if (inFlightTurnRef.current?.isLocal) {
              dragBaseDxRef.current = gs.dx;
              flushInFlightTurn();
            } else {
              dragBaseDxRef.current = 0;
            }
          },
          onPanResponderTerminationRequest: () => false,
          onPanResponderMove: (_evt, gs) => {
            const p = latestPropsRef.current;
            if (!didCaptureMoveRef.current) {
              if (p.hudVisible || p.isLoading) {
                return;
              }
              if (isAnimatingRef.current && !inFlightTurnRef.current?.isLocal) {
                return;
              }
              if (!shouldCaptureHorizontalSwipe(gs.dx, gs.dy)) {
                return;
              }
              didCaptureMoveRef.current = true;
              isDraggingRef.current = true;
              queuedTurnRef.current = null;
              if (inFlightTurnRef.current?.isLocal) {
                dragBaseDxRef.current = gs.dx;
                flushInFlightTurn();
              } else {
                dragBaseDxRef.current = 0;
              }
            }
            isDraggingRef.current = true;
            const prevAvail = p.hasLocalPrev || p.canGoPrevForumPage;
            const nextAvail = p.hasLocalNext || p.canGoNextForumPage;
            const relDx = gs.dx - dragBaseDxRef.current;
            const offset = computePagedDragOffset(
              relDx,
              p.viewportWidth,
              prevAvail,
              nextAvail,
            );
            dragOffsetRef.current = offset;
            dragX.setValue(offset);
          },
          onPanResponderRelease: (evt, gs) => {
            const wasMove = didCaptureMoveRef.current;
            didCaptureMoveRef.current = false;
            isDraggingRef.current = false;
            const relDx = gs.dx - dragBaseDxRef.current;
            dragBaseDxRef.current = 0;
            if (!wasMove) {
              if (Math.abs(gs.dx) <= 10 && Math.abs(gs.dy) <= 10) {
                handleTap(evt.nativeEvent.pageX);
              }
              return;
            }
            const p = latestPropsRef.current;
            const prevAvail = p.hasLocalPrev || p.canGoPrevForumPage;
            const nextAvail = p.hasLocalNext || p.canGoNextForumPage;
            const action = resolvePagedSwipeAction(
              relDx,
              gs.vx,
              p.viewportWidth,
              prevAvail,
              nextAvail,
            );

            if (action === 'next') {
              commitTurn('next');
            } else if (action === 'prev') {
              commitTurn('prev');
            } else if (action === 'boundary-next') {
              snapBack();
              p.onBoundaryNext();
            } else if (action === 'boundary-prev') {
              snapBack();
              p.onBoundaryPrev();
            } else {
              snapBack();
            }
          },
          onPanResponderTerminate: () => {
            const wasMove = didCaptureMoveRef.current;
            didCaptureMoveRef.current = false;
            isDraggingRef.current = false;
            dragBaseDxRef.current = 0;
            if (wasMove) {
              snapBack();
            }
          },
        }),
      [dragX, commitTurn, snapBack, flushInFlightTurn, handleTap],
    );

    const currentTranslateX = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [-pageWidth, 0, pageWidth],
          outputRange: [-pageWidth, 0, canGoPrev ? 0 : pageWidth],
          extrapolate: 'clamp',
        }),
      [dragX, pageWidth, canGoPrev],
    );

    const prevTranslateX = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [0, pageWidth],
          outputRange: [-pageWidth, 0],
          extrapolate: 'clamp',
        }),
      [dragX, pageWidth],
    );

    const prevEdgeShadowOpacity = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [0, 2, pageWidth - 2, pageWidth],
          outputRange: [0, 1, 1, 0],
          extrapolate: 'clamp',
        }),
      [dragX, pageWidth],
    );

    const currentEdgeShadowOpacity = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [-pageWidth, -pageWidth + 2, -2, 0],
          outputRange: [0, 1, 1, 0],
          extrapolate: 'clamp',
        }),
      [dragX, pageWidth],
    );

    const currentDimOpacity = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [0, pageWidth],
          outputRange: [0, 0.2],
          extrapolate: 'clamp',
        }),
      [dragX, pageWidth],
    );

    const nextRevealScale = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [-pageWidth, 0],
          outputRange: [1, 0.97],
          extrapolate: 'clamp',
        }),
      [dragX, pageWidth],
    );

    const nextDimOpacity = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [-pageWidth, 0],
          outputRange: [0, 0.18],
          extrapolate: 'clamp',
        }),
      [dragX, pageWidth],
    );

    const prevBoundaryOpacity = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [0, 1],
          outputRange: [0, 1],
          extrapolate: 'clamp',
        }),
      [dragX],
    );

    const nextBoundaryOpacity = useMemo(
      () =>
        dragX.interpolate({
          inputRange: [-1, 0],
          outputRange: [1, 0],
          extrapolate: 'clamp',
        }),
      [dragX],
    );

    const renderBoundaryCard = (direction: 'prev' | 'next') => {
      const targetPage = direction === 'prev' ? currentPage - 1 : currentPage + 1;
      const isHardLimit = direction === 'prev' ? !canGoPrev : !canGoNext;
      const isTransitionLoading =
        !isHardLimit && (loadingDirection === direction || isLoading);
      return (
        <View style={[styles.boundaryCard, { backgroundColor }]}>
          <MyText style={{ fontSize: 16, fontWeight: '700', color: textMutedColor }}>
            {isHardLimit
              ? direction === 'prev'
                ? '已经是第一页了'
                : '已经是最后一页了'
              : `第 ${targetPage} / ${maxPage} 页`}
          </MyText>
          {!isHardLimit ? (
            isTransitionLoading ? (
              <View style={styles.boundaryLoadingRow}>
                <ActivityIndicator size="small" color={textMutedColor} />
                <MyText style={{ fontSize: 13, color: textMutedColor }}>
                  {direction === 'prev' ? '正在加载上一页...' : '正在加载下一页...'}
                </MyText>
              </View>
            ) : (
              <MyText style={{ fontSize: 13, color: textMutedColor, marginTop: 6 }}>
                {direction === 'prev' ? '松开加载上一页' : '松开加载下一页'}
              </MyText>
            )
          ) : null}
        </View>
      );
    };

    return (
      <View
        ref={containerRef}
        onLayout={handleContainerLayout}
        style={[styles.container, { backgroundColor }]}
        {...panResponder.panHandlers}
      >
        {/* Underneath Layer: Next Slice (or boundary card) */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.pageLayer,
            {
              zIndex: 1,
              backgroundColor,
              opacity: canGoNext ? 1 : nextBoundaryOpacity,
              transform: canGoNext ? [{ scale: nextRevealScale }] : undefined,
            },
          ]}
        >
          {hasLocalNext ? renderNextSlice() : renderBoundaryCard('next')}
          {canGoNext ? (
            <Animated.View
              pointerEvents="none"
              style={[styles.dimOverlay, { opacity: nextDimOpacity }]}
            />
          ) : null}
        </Animated.View>

        {/* Hard-start boundary hint behind Current when swiping right at P.1 slice 0 */}
        {!canGoPrev ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pageLayer,
              { zIndex: 1, backgroundColor, opacity: prevBoundaryOpacity },
            ]}
          >
            {renderBoundaryCard('prev')}
          </Animated.View>
        ) : null}

        {/* Active Layer: Current Slice */}
        <Animated.View
          style={[
            styles.pageLayer,
            {
              zIndex: 2,
              backgroundColor,
              transform: [{ translateX: currentTranslateX }],
            },
          ]}
        >
          <ScrollView
            ref={currentScrollRef}
            style={styles.scrollFill}
            contentContainerStyle={styles.scrollContent}
            bounces={false}
            showsVerticalScrollIndicator={false}
          >
            <Pressable
              style={styles.pressFill}
              onPress={(e) => handleTap(e.nativeEvent.pageX)}
            >
              {renderCurrentSlice()}
            </Pressable>
          </ScrollView>

          {canGoPrev ? (
            <Animated.View
              pointerEvents="none"
              style={[styles.dimOverlay, { opacity: currentDimOpacity }]}
            />
          ) : null}
        </Animated.View>

        {/* Current page cast shadow (sibling in container to avoid Android child clipping) */}
        {canGoNext ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.castShadowLayer,
              {
                zIndex: 2,
                left: pageWidth,
                borderLeftColor: borderColor,
                opacity: currentEdgeShadowOpacity,
                transform: [{ translateX: currentTranslateX }],
              },
            ]}
          >
            <PageEdgeShadow />
          </Animated.View>
        ) : null}

        {/* Top Sliding Layer: Previous Slice (slides in from left on top of Current) */}
        {canGoPrev ? (
          <>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.pageLayer,
                {
                  zIndex: 3,
                  backgroundColor,
                  transform: [{ translateX: prevTranslateX }],
                },
              ]}
            >
              {hasLocalPrev ? renderPrevSlice() : renderBoundaryCard('prev')}
            </Animated.View>
            <Animated.View
              pointerEvents="none"
              style={[
                styles.castShadowLayer,
                {
                  zIndex: 3,
                  left: pageWidth,
                  borderLeftColor: borderColor,
                  opacity: prevEdgeShadowOpacity,
                  transform: [{ translateX: prevTranslateX }],
                },
              ]}
            >
              <PageEdgeShadow />
            </Animated.View>
          </>
        ) : null}
      </View>
    );
  },
);

NovelPagedTurnView.displayName = 'NovelPagedTurnView';

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
  },
  pageLayer: {
    ...StyleSheet.absoluteFillObject,
  },
  scrollFill: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  pressFill: {
    flex: 1,
  },
  dimOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000000',
  },
  castShadowLayer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 12,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  edgeShadowContainer: {
    flex: 1,
    flexDirection: 'row',
  },
  edgeShadowBand: {
    height: '100%',
  },
  boundaryCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  boundaryLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
});

export default NovelPagedTurnView;

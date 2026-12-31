import React, { useCallback, useEffect, useState } from 'react';
import { Slide, SlideElement, SlideMaster } from '../types';
import {
  getInitialSlideIndex,
  getNextSlideIndex,
  getPrevSlideIndex,
  isExitKey,
  isNextSlideKey,
  isPrevSlideKey,
  isRightHalfClick,
} from './slideshowNavigation';
import { X, ChevronLeft, ChevronRight, Target, Monitor } from 'lucide-react';
import { cssFamily } from '../fonts/names';
import { emitSyncEvent, onSyncEvent } from '../platform';
import type { PresenterSyncMessage } from './model';

interface SlideshowProps {
  slides: Slide[];
  masters?: SlideMaster[];
  initialIndex?: number;
  mode?: 'beginning' | 'current';
  slideSize?: '16:9' | '16:10' | '4:3';
  presenterChannel?: string;
  onOpenPresenter?: (channelId: string, slideIndex: number) => void;
  onExit: () => void;
}

export const Slideshow: React.FC<SlideshowProps> = ({
  slides,
  masters,
  initialIndex = 0,
  mode = 'current',
  slideSize = '16:9',
  presenterChannel,
  onOpenPresenter,
  onExit,
}) => {
  const [index, setIndex] = useState(() =>
    getInitialSlideIndex(mode, initialIndex, slides.length)
  );
  const [revealedStep, setRevealedStep] = useState(0);
  const [laserActive, setLaserActive] = useState(false);
  const [mousePos, setMousePos] = useState({ x: -100, y: -100 });
  const channelId = presenterChannel || 'folio_presenter_default';

  const baseWidth = 960;
  const baseHeight = slideSize === '4:3' ? 720 : slideSize === '16:10' ? 600 : 540;

  const [windowSize, setWindowSize] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    const handleResize = () => {
      setWindowSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const scale = Math.min(
    (windowSize.width - 24) / baseWidth,
    (windowSize.height - 24) / baseHeight
  );

  const currentSlide: Slide | undefined = slides[index] || slides[0];
  const clickAnimations = (currentSlide?.animations || [])
    .filter((a) => a.trigger !== 'withPrevious')
    .sort((a, b) => a.order - b.order);

  const stepForward = useCallback(() => {
    if (revealedStep < clickAnimations.length) {
      setRevealedStep((s) => s + 1);
      return;
    }
    const next = getNextSlideIndex(index, slides.length);
    if (next !== index) {
      setIndex(next);
      setRevealedStep(0);
    }
  }, [revealedStep, clickAnimations.length, index, slides.length]);

  const stepBackward = useCallback(() => {
    if (revealedStep > 0) {
      setRevealedStep((s) => s - 1);
      return;
    }
    const prev = getPrevSlideIndex(index, slides.length);
    if (prev !== index) {
      setIndex(prev);
      setRevealedStep(0);
    }
  }, [revealedStep, index, slides.length]);

  useEffect(() => {
    void emitSyncEvent(channelId, {
      type: 'state',
      slideIndex: index,
      revealedStep,
    } satisfies PresenterSyncMessage);
  }, [channelId, index, revealedStep]);

  useEffect(() => {
    return onSyncEvent(channelId, (raw) => {
      const msg = raw as PresenterSyncMessage | null;
      if (!msg) return;
      if (msg.type === 'goto' && typeof msg.slideIndex === 'number') {
        setIndex(Math.max(0, Math.min(slides.length - 1, msg.slideIndex)));
        setRevealedStep(0);
      } else if (msg.type === 'next') {
        stepForward();
      } else if (msg.type === 'prev') {
        stepBackward();
      } else if (msg.type === 'exit') {
        onExit();
      }
    });
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isExitKey(e.key)) {
        e.preventDefault();
        onExit();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLaserActive((v) => !v);
      } else if (isNextSlideKey(e.key)) {
        e.preventDefault();
        stepForward();
      } else if (isPrevSlideKey(e.key)) {
        e.preventDefault();
        stepBackward();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stepForward, stepBackward, onExit]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button, video, input, textarea, [data-folio-no-advance]')) {
      return;
    }
    if (isRightHalfClick(e.clientX, windowSize.width)) {
      stepForward();
    } else {
      stepBackward();
    }
  };

  const transitionType = currentSlide?.transition?.type || 'none';
  const transitionDur = currentSlide?.transition?.durationMs || 450;
  const master = masters?.[0];

  return (
    <div
      role="region"
      aria-label="Slide Show"
      data-testid="folio-slideshow"
      onClick={handleClick}
      onMouseMove={(e) => {
        setMousePos({ x: e.clientX, y: e.clientY });
      }}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        width: '100vw',
        height: '100vh',
        backgroundColor: '#000000',
        zIndex: 99999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        userSelect: 'none',
        cursor: laserActive ? 'none' : 'default',
      }}
    >
      <style>{`
        @keyframes folioTrFade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes folioTrPush { from { transform: scale(${scale}) translateX(18%); opacity: 0.35; } to { transform: scale(${scale}) translateX(0); opacity: 1; } }
        @keyframes folioTrWipe { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0 0 0 0); } }
        @keyframes folioTrSplit { from { clip-path: inset(50% 0 50% 0); } to { clip-path: inset(0 0 0 0); } }
        @keyframes folioAnimFade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes folioAnimFly { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes folioAnimZoom { from { opacity: 0; transform: scale(0.75); } to { opacity: 1; transform: scale(1); } }
      `}</style>
      {/* Slide Canvas */}
      <div
        key={currentSlide?.id || index}
        data-testid="slideshow-slide"
        style={{
          width: `${baseWidth}px`,
          height: `${baseHeight}px`,
          backgroundColor: master?.background || currentSlide?.background || '#ffffff',
          position: 'relative',
          transform: `scale(${scale})`,
          transformOrigin: 'center center',
          boxShadow: '0 10px 40px rgba(0,0,0,0.8)',
          overflow: 'hidden',
          animation:
            transitionType === 'fade'
              ? `folioTrFade ${transitionDur}ms ease`
              : transitionType === 'push'
              ? `folioTrPush ${transitionDur}ms ease`
              : transitionType === 'wipe'
              ? `folioTrWipe ${transitionDur}ms ease`
              : transitionType === 'split'
              ? `folioTrSplit ${transitionDur}ms ease`
              : undefined,
        }}
      >
        {(currentSlide?.elements || []).map((elem) => {
          const clickIdx = clickAnimations.findIndex((a) => a.elementId === elem.id);
          const anim = (currentSlide?.animations || []).find((a) => a.elementId === elem.id);
          const isHiddenYet = clickIdx >= 0 && clickIdx >= revealedStep;
          const animCss =
            anim && !isHiddenYet
              ? anim.effect === 'fadeIn'
                ? 'folioAnimFade 350ms ease'
                : anim.effect === 'flyIn'
                ? 'folioAnimFly 380ms ease'
                : anim.effect === 'zoom'
                ? 'folioAnimZoom 350ms ease'
                : undefined
              : undefined;
          if (isHiddenYet) return null;
          return <SlideshowElement key={elem.id} element={elem} animationCss={animCss} />;
        })}
        {(master?.footerText || master?.showSlideNumber) && (
          <div
            style={{
              position: 'absolute',
              left: 20,
              right: 20,
              bottom: 10,
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              color: '#64748b',
              pointerEvents: 'none',
            }}
          >
            <span>{master?.footerText || ''}</span>
            <span>{master?.showSlideNumber ? `${index + 1}` : ''}</span>
          </div>
        )}
      </div>

      {/* Controls Overlay */}
      <div
        data-folio-no-advance
        style={{
          position: 'absolute',
          bottom: 12,
          right: 16,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          backgroundColor: 'rgba(20, 24, 28, 0.75)',
          padding: '4px 12px',
          borderRadius: 6,
          color: '#ffffff',
          fontSize: 12,
          zIndex: 10,
        }}
      >
        <button
          type="button"
          aria-label="Previous slide"
          onClick={(e) => {
            e.stopPropagation();
            stepBackward();
          }}
          disabled={index === 0 && revealedStep === 0}
          style={{
            background: 'none',
            border: 'none',
            color: index === 0 && revealedStep === 0 ? '#6b7280' : '#ffffff',
            cursor: index === 0 && revealedStep === 0 ? 'default' : 'pointer',
            padding: 2,
          }}
        >
          <ChevronLeft size={16} />
        </button>
        <span data-testid="slideshow-counter">
          {index + 1} / {slides.length}
        </span>
        <button
          type="button"
          aria-label="Next slide"
          onClick={(e) => {
            e.stopPropagation();
            stepForward();
          }}
          disabled={index >= slides.length - 1 && revealedStep >= clickAnimations.length}
          style={{
            background: 'none',
            border: 'none',
            color: index >= slides.length - 1 && revealedStep >= clickAnimations.length ? '#6b7280' : '#ffffff',
            cursor: index >= slides.length - 1 && revealedStep >= clickAnimations.length ? 'default' : 'pointer',
            padding: 2,
          }}
        >
          <ChevronRight size={16} />
        </button>
        {onOpenPresenter && (
          <button
            type="button"
            aria-label="Presenter View"
            title="Presenter View"
            data-testid="slideshow-presenter-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenPresenter(channelId, index);
            }}
            style={{
              background: 'none',
              border: 'none',
              color: '#ffffff',
              cursor: 'pointer',
              padding: '2px 4px',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <Monitor size={14} />
          </button>
        )}
        <button
          type="button"
          aria-label="Laser pointer"
          data-testid="slideshow-laser-btn"
          onClick={(e) => {
            e.stopPropagation();
            setLaserActive((v) => !v);
          }}
          style={{
            background: laserActive ? 'rgba(239, 68, 68, 0.4)' : 'none',
            border: laserActive ? '1px solid #ef4444' : 'none',
            borderRadius: 4,
            color: laserActive ? '#ef4444' : '#ffffff',
            cursor: 'pointer',
            padding: '2px 4px',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 11,
          }}
          title="Laser pointer (L)"
        >
          <Target size={14} />
        </button>
        <button
          type="button"
          aria-label="Exit slideshow"
          data-testid="folio-slideshow-exit"
          onClick={(e) => {
            e.stopPropagation();
            onExit();
          }}
          style={{
            background: 'none',
            border: 'none',
            color: '#ffffff',
            cursor: 'pointer',
            padding: 2,
            marginLeft: 4,
          }}
        >
          <X size={16} />
        </button>
      </div>

      {laserActive && (
        <div
          data-testid="slideshow-laser"
          className="folio-laser-pointer"
          style={{
            position: 'fixed',
            left: mousePos.x,
            top: mousePos.y,
            width: 14,
            height: 14,
            borderRadius: '50%',
            backgroundColor: '#ef4444',
            boxShadow: '0 0 10px 3px rgba(239, 68, 68, 0.8), 0 0 20px 6px rgba(239, 68, 68, 0.5)',
            transform: 'translate(-50%, -50%)',
            pointerEvents: 'none',
            zIndex: 100000,
            transition: 'transform 0.05s ease-out',
          }}
        />
      )}
    </div>
  );
};

export function SlideshowElement({
  element: elem,
  animationCss,
}: {
  element: SlideElement;
  animationCss?: string;
}) {
  const isLine = elem.shape === 'line';

  return (
    <div
      style={{
        position: 'absolute',
        left: `${elem.x}%`,
        top: `${elem.y}%`,
        width: `${elem.width}%`,
        height: `${elem.height}%`,
        boxSizing: 'border-box',
        overflow: 'hidden',
        transform: elem.rotation ? `rotate(${elem.rotation}deg)` : undefined,
        opacity: elem.opacity ?? 1,
        boxShadow: elem.shadow ? '0 8px 20px rgba(0,0,0,0.22)' : undefined,
        animation: animationCss,
      }}
    >
      {elem.type === 'text' && (
        <div
          style={{
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent:
              elem.align === 'left' ? 'flex-start' : elem.align === 'right' ? 'flex-end' : 'center',
            textAlign: elem.align || 'left',
            fontFamily: cssFamily(elem.fontFamily, 'Noto Sans'),
            fontSize: `${elem.fontSize || 18}px`,
            fontWeight: elem.bold ? 700 : 400,
            fontStyle: elem.italic ? 'italic' : 'normal',
            textDecoration: elem.underline ? 'underline' : 'none',
            color: elem.color || '#1e2022',
            padding: '8px',
            boxSizing: 'border-box',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {elem.text}
        </div>
      )}

      {elem.type === 'image' && elem.src && (
        <img
          src={elem.src}
          alt=""
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            pointerEvents: 'none',
          }}
        />
      )}

      {elem.type === 'rect' && (
        <div style={{ position: 'relative', width: '100%', height: '100%' }}>
          {isLine ? (
            <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center' }}>
              <div
                style={{
                  width: '100%',
                  borderTop: `${elem.borderWidth || 2}px solid ${elem.borderColor || '#0f766e'}`,
                }}
              />
            </div>
          ) : elem.shape === 'triangle' ? (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0 }}
            >
              <polygon
                points="50,0 100,100 0,100"
                fill={elem.fill || '#d6f3ef'}
                stroke={elem.borderColor || 'none'}
                strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0}
              />
            </svg>
          ) : elem.shape === 'diamond' ? (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0 }}>
              <polygon points="50,0 100,50 50,100 0,50" fill={elem.fill || '#d6f3ef'} stroke={elem.borderColor || 'none'} strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0} />
            </svg>
          ) : elem.shape === 'arrow' ? (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0 }}>
              <polygon points="0,30 62,30 62,10 100,50 62,90 62,70 0,70" fill={elem.fill || '#d6f3ef'} stroke={elem.borderColor || 'none'} strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0} />
            </svg>
          ) : elem.shape === 'star' ? (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0 }}>
              <polygon points="50,2 63,36 98,38 70,60 80,96 50,75 20,96 30,60 2,38 37,36" fill={elem.fill || '#fef08a'} stroke={elem.borderColor || 'none'} strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0} />
            </svg>
          ) : elem.shape === 'callout' ? (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: 'absolute', width: '100%', height: '100%', top: 0, left: 0 }}>
              <polygon points="2,2 98,2 98,74 42,74 22,96 26,74 2,74" fill={elem.fill || '#e0f2fe'} stroke={elem.borderColor || 'none'} strokeWidth={elem.borderColor ? elem.borderWidth || 1 : 0} />
            </svg>
          ) : elem.shape === 'ellipse' ? (
            <div
              style={{
                position: 'absolute',
                width: '100%',
                height: '100%',
                top: 0,
                left: 0,
                borderRadius: '50%',
                backgroundColor: elem.fill || '#d6f3ef',
                border: elem.borderColor ? `${elem.borderWidth || 1}px solid ${elem.borderColor}` : 'none',
                boxSizing: 'border-box',
              }}
            />
          ) : (
            <div
              style={{
                position: 'absolute',
                width: '100%',
                height: '100%',
                top: 0,
                left: 0,
                borderRadius: elem.shape === 'roundRect' ? 8 : 0,
                backgroundColor: elem.fill || '#d6f3ef',
                border: elem.borderColor ? `${elem.borderWidth || 1}px solid ${elem.borderColor}` : 'none',
                boxSizing: 'border-box',
              }}
            />
          )}

          {elem.text && (
            <div
              style={{
                position: 'relative',
                zIndex: 2,
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent:
                  elem.align === 'left' ? 'flex-start' : elem.align === 'right' ? 'flex-end' : 'center',
                textAlign: elem.align || 'center',
                fontFamily: cssFamily(elem.fontFamily, 'Noto Sans'),
                fontSize: `${elem.fontSize || 18}px`,
                fontWeight: elem.bold ? 700 : 400,
                fontStyle: elem.italic ? 'italic' : 'normal',
                textDecoration: elem.underline ? 'underline' : 'none',
                color: elem.color || '#1e2022',
                padding: '8px',
                boxSizing: 'border-box',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {elem.text}
            </div>
          )}
        </div>
      )}

      {elem.type === 'table' && elem.rows && (
        <table
          style={{
            width: '100%',
            height: '100%',
            borderCollapse: 'collapse',
            tableLayout: 'fixed',
            backgroundColor: '#ffffff',
          }}
        >
          <tbody>
            {elem.rows.map((row, rIdx) => (
              <tr key={rIdx}>
                {row.map((cellText, cIdx) => {
                  const styled = elem.tableCells?.[rIdx]?.[cIdx];
                  return (
                  <td
                    key={cIdx}
                    style={{
                      border: '1px solid #1e2022',
                      padding: '4px',
                      fontSize: '13px',
                      fontWeight: styled?.bold ? 700 : 400,
                      backgroundColor: styled?.fill || undefined,
                      color: styled?.color || elem.color || '#1e2022',
                      fontFamily: cssFamily(elem.fontFamily, 'Noto Sans'),
                      verticalAlign: 'top',
                    }}
                  >
                    {cellText}
                  </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {elem.type === 'video' && elem.src && (
        <video
          src={elem.src}
          controls
          playsInline
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      )}
    </div>
  );
}

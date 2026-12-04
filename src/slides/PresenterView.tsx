import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, X } from 'lucide-react';
import type { PresentationModel, Slide } from '../types';
import { emitSyncEvent, onSyncEvent } from '../platform';
import type { PresenterSyncMessage } from './model';
import { SlideshowElement } from './Slideshow';
import { t } from '../i18n/instance';

interface PresenterViewProps {
  presentation: PresentationModel;
  initialIndex?: number;
  initialStep?: number;
  syncChannel: string;
  standaloneWindow?: boolean;
  onExit: () => void;
}

function formatTimer(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const PresenterView: React.FC<PresenterViewProps> = ({
  presentation,
  initialIndex = 0,
  initialStep = 0,
  syncChannel,
  standaloneWindow = false,
  onExit,
}) => {
  const slides = presentation.slides || [];
  const [slideIndex, setSlideIndex] = useState(initialIndex);
  const [revealedStep, setRevealedStep] = useState(initialStep);
  const [elapsed, setElapsed] = useState(0);
  const [timerRunning, setTimerRunning] = useState(true);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  useEffect(() => {
    return onSyncEvent(syncChannel, (raw) => {
      const msg = raw as PresenterSyncMessage | undefined;
      if (!msg) return;
      if (msg.type === 'state' && typeof msg.slideIndex === 'number') {
        setSlideIndex(Math.max(0, Math.min(slides.length - 1, msg.slideIndex)));
        setRevealedStep(msg.revealedStep || 0);
      } else if (msg.type === 'exit') {
        onExit();
      }
    });
  }, [syncChannel, slides.length, onExit]);

  const currentSlide: Slide | undefined = slides[slideIndex] || slides[0];
  const nextSlide: Slide | undefined = slides[slideIndex + 1];
  const slideSize = presentation.slideSize || '16:9';
  const baseW = 960;
  const baseH = slideSize === '4:3' ? 720 : slideSize === '16:10' ? 600 : 540;

  const send = (msg: PresenterSyncMessage) => {
    void emitSyncEvent(syncChannel, msg);
  };

  const MiniCanvas = ({ slide, w, h }: { slide: Slide; w: number; h: number }) => {
    const sc = Math.min(w / baseW, h / baseH);
    return (
      <div
        style={{
          width: baseW * sc,
          height: baseH * sc,
          position: 'relative',
          backgroundColor: presentation.masters?.[0]?.background || slide.background || '#ffffff',
          overflow: 'hidden',
          borderRadius: 6,
          boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
        }}
      >
        <div
          style={{
            width: baseW,
            height: baseH,
            transform: `scale(${sc})`,
            transformOrigin: 'top left',
            position: 'relative',
          }}
        >
          {(slide.elements || []).map((elem) => (
            <SlideshowElement key={elem.id} element={elem} />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div
      data-testid="folio-presenter-view"
      style={{
        position: standaloneWindow ? 'relative' : 'fixed',
        inset: standaloneWindow ? undefined : 0,
        width: standaloneWindow ? '100vw' : undefined,
        height: '100vh',
        backgroundColor: '#181a1f',
        color: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        zIndex: 100001,
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      {/* Top Bar: Timer + Slide Counter + End Show */}
      <div
        style={{
          height: 44,
          padding: '0 16px',
          borderBottom: '1px solid #2e323c',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          backgroundColor: '#111317',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <strong style={{ fontSize: 13 }}>{t('ribbon.presenterView')}</strong>
          <span
            data-testid="presenter-timer"
            style={{
              fontFamily: 'monospace',
              fontSize: 16,
              fontWeight: 700,
              color: '#38bdf8',
            }}
          >
            {formatTimer(elapsed)}
          </span>
          <button
            type="button"
            aria-label={timerRunning ? 'Pause timer' : 'Resume timer'}
            onClick={() => setTimerRunning((v) => !v)}
            style={{ background: '#262a34', color: '#fff', border: 'none', borderRadius: 4, padding: '4px 6px', cursor: 'pointer' }}
          >
            {timerRunning ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            type="button"
            aria-label="Reset timer"
            onClick={() => setElapsed(0)}
            style={{ background: '#262a34', color: '#fff', border: 'none', borderRadius: 4, padding: '4px 6px', cursor: 'pointer' }}
          >
            <RotateCcw size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 13 }}>
            {t('slides.count', { count: slides.length })} · {slideIndex + 1} / {slides.length}
            {revealedStep > 0 ? ` (Step ${revealedStep})` : ''}
          </span>
          <button
            type="button"
            data-testid="presenter-exit-btn"
            onClick={() => {
              send({ type: 'exit' });
              onExit();
            }}
            style={{
              background: '#dc2626',
              color: '#ffffff',
              border: 'none',
              borderRadius: 4,
              padding: '5px 10px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            <X size={14} />
            {t('common.close')}
          </button>
        </div>
      </div>

      {/* Main Presenter Grid */}
      <div
        style={{
          flex: 1,
          display: 'grid',
          gridTemplateColumns: '1.35fr 1fr',
          gap: 18,
          padding: 18,
          overflow: 'hidden',
        }}
      >
        {/* Left: Current Slide + Nav Controls */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ fontSize: 12, color: '#94a3b8', alignSelf: 'flex-start' }}>
            {t('slides.currentSlide') || 'Current Slide'}
          </div>
          {currentSlide && <MiniCanvas slide={currentSlide} w={580} h={340} />}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              data-testid="presenter-prev-btn"
              onClick={() => send({ type: 'prev' })}
              style={{
                padding: '8px 16px',
                borderRadius: 6,
                border: '1px solid #3f4451',
                backgroundColor: '#262a34',
                color: '#ffffff',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              data-testid="presenter-next-btn"
              onClick={() => send({ type: 'next' })}
              style={{
                padding: '8px 20px',
                borderRadius: 6,
                border: 'none',
                backgroundColor: '#0f6cbd',
                color: '#ffffff',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontWeight: 600,
              }}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>

        {/* Right: Next Slide + Speaker Notes */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
          <div style={{ fontSize: 12, color: '#94a3b8' }}>
            {t('slides.nextSlide') || 'Next Slide'}
          </div>
          {nextSlide ? (
            <MiniCanvas slide={nextSlide} w={340} h={195} />
          ) : (
            <div
              style={{
                height: 180,
                borderRadius: 6,
                border: '1px dashed #3f4451',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#64748b',
                fontSize: 13,
              }}
            >
              End of Presentation
            </div>
          )}
          <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>{t('slides.notes')}</div>
          <div
            data-testid="presenter-notes"
            style={{
              flex: 1,
              backgroundColor: '#111317',
              border: '1px solid #2e323c',
              borderRadius: 6,
              padding: 12,
              fontSize: 16,
              lineHeight: 1.5,
              color: '#e2e8f0',
              overflowY: 'auto',
              whiteSpace: 'pre-wrap',
            }}
          >
            {currentSlide?.notes || '—'}
          </div>
        </div>
      </div>

      {/* Bottom Slide Jump Strip */}
      <div
        style={{
          height: 68,
          borderTop: '1px solid #2e323c',
          backgroundColor: '#111317',
          padding: '8px 16px',
          display: 'flex',
          gap: 8,
          overflowX: 'auto',
          alignItems: 'center',
        }}
      >
        {slides.map((s, idx) => (
          <button
            key={s.id}
            type="button"
            onClick={() => send({ type: 'goto', slideIndex: idx, revealedStep: 0 })}
            style={{
              minWidth: 72,
              height: 46,
              padding: '4px 8px',
              borderRadius: 4,
              border: idx === slideIndex ? '2px solid #38bdf8' : '1px solid #3f4451',
              backgroundColor: idx === slideIndex ? '#1e3a5f' : '#1e222b',
              color: '#ffffff',
              fontSize: 11,
              cursor: 'pointer',
              textAlign: 'left',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {idx + 1}. {s.title || `Slide ${idx + 1}`}
          </button>
        ))}
      </div>
    </div>
  );
};

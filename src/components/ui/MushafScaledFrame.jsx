import { useEffect, useRef, useState } from 'react';

const DEFAULT_VIRTUAL_WIDTH = 740;
const BASE_FONT_PX = 29;

/**
 * Renders a Mushaf page on a fixed virtual canvas and scales it
 * uniformly like a vector image to fit any smaller container (mobile/tablet/two-page).
 * @param {{ fontScale?: number, virtualWidth?: number, children: import('react').ReactNode }} props
 */
export default function MushafScaledFrame({ fontScale = 1, virtualWidth = DEFAULT_VIRTUAL_WIDTH, children }) {
  const outerRef = useRef(null);
  const innerRef = useRef(null);
  const [metrics, setMetrics] = useState({ scale: 1, height: null });

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return undefined;

    const update = () => {
      const availW = outer.clientWidth;
      if (!availW) return;
      const scale = availW < virtualWidth ? availW / virtualWidth : 1;
      const naturalH = inner.offsetHeight;
      setMetrics((prev) => {
        const nextH = naturalH > 0 ? Math.ceil(naturalH * scale) : null;
        if (Math.abs(prev.scale - scale) < 0.001 && prev.height === nextH) return prev;
        return { scale, height: nextH };
      });
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(outer);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [virtualWidth]);

  const isScaled = metrics.scale < 0.999;
  const fontSizePx = (BASE_FONT_PX * fontScale).toFixed(2);

  return (
    <div
      id="mushaf-scale-viewport"
      ref={outerRef}
      className="mushaf-scale-viewport"
      style={{
        maxWidth: `${virtualWidth}px`,
        ...(isScaled && metrics.height ? { height: `${metrics.height}px` } : {}),
      }}
    >
      <div
        ref={innerRef}
        className={`mushaf-page-lines ${isScaled ? 'mushaf-page-lines--scaled' : ''}`}
        style={{
          width: `${virtualWidth}px`,
          '--mushaf-font-px': `${fontSizePx}px`,
          transform: isScaled ? `scale(${metrics.scale.toFixed(5)})` : undefined,
        }}
      >
        {children}
      </div>
    </div>
  );
}

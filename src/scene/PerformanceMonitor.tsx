import { useEffect } from 'react';
import { addAfterEffect, useThree } from '@react-three/fiber';

export function PerformanceMonitor() {
  const gl = useThree(state => state.gl);
  const scene = useThree(state => state.scene);
  useEffect(() => {
    const panel = document.createElement('pre');
    panel.dataset.testid = 'performance-panel';
    panel.setAttribute('aria-label', 'F3 性能面板');
    panel.style.cssText = 'display:none;position:fixed;top:80px;left:12px;z-index:2000;padding:12px;border-radius:8px;background:#14251eee;color:#c9ffcb;font:13px/1.7 monospace;pointer-events:none;white-space:pre-wrap';
    document.body.append(panel);
    let visible = false, last = performance.now(), started = last, frames = 0;
    let calls = 0, triangles = 0;
    const durations: number[] = [];
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'F3' || event.repeat) return;
      event.preventDefault(); visible = !visible; panel.style.display = visible ? 'block' : 'none';
    };
    window.addEventListener('keydown', keydown);
    const unsubscribe = addAfterEffect(() => {
      const now = performance.now();
      if (document.hidden) { started = last = now; frames = 0; durations.length = 0; return; }
      durations.push(now - last); last = now; frames++;
      calls = Math.max(calls, gl.info.render.calls);
      triangles = Math.max(triangles, gl.info.render.triangles);
      if (now - started < 1000) return;
      const sorted = durations.sort((a, b) => a - b);
      const sample = { fps: frames * 1000 / (now - started), calls, triangles,
        textures: gl.info.memory.textures, geometries: gl.info.memory.geometries,
        p95Ms: sorted[Math.floor(sorted.length * .95)] ?? 0, maxFrameMs: sorted.at(-1) ?? 0, at: now };
      scene.userData.performance = sample;
      panel.textContent = ['F3 性能面板', 'FPS ' + sample.fps.toFixed(1) + ' | DrawCalls ' + calls + ' / 120',
        'Triangles ' + triangles.toLocaleString(), 'Textures ' + sample.textures + ' / 45 | Geometries ' + sample.geometries,
        'P95 ' + sample.p95Ms.toFixed(1) + 'ms | Max ' + sample.maxFrameMs.toFixed(1) + 'ms'].join('\n');
      panel.style.color = calls <= 120 && sample.textures <= 45 && sample.fps >= 55 ? '#c9ffcb' : '#ffd38a';
      frames = calls = triangles = 0; durations.length = 0; started = now;
    });
    return () => { unsubscribe(); window.removeEventListener('keydown', keydown); panel.remove(); };
  }, [gl, scene]);
  return null;
}

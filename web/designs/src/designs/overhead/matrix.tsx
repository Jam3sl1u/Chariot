import { useEffect, useRef } from 'react';
import { useStill } from '../../core/scene';

// The 5x7 lettering roadside message boards use. One byte per column, top row in the lowest bit.
const GLYPHS: Record<string, string> = { A: '7e1111117e', B: '7f49494936', C: '3e41414122', D: '7f4141221c', E: '7f49494941', F: '7f09090901', G: '3e4149497a', H: '7f0808087f', I: '00417f4100', J: '2040413f01', K: '7f08142241', L: '7f40404040', M: '7f020c027f', N: '7f0408107f', O: '3e4141413e', P: '7f09090906', Q: '3e4151215e', R: '7f09192946', S: '4649494931', T: '01017f0101', U: '3f4040403f', V: '1f2040201f', W: '3f4038403f', X: '6314081463', Y: '0708700807', Z: '6151494543', 0: '3e5149453e', 1: '00427f4000', 2: '4261514946', 3: '2141454b31', 4: '1814127f10', 5: '2745454539', 6: '3c4a494930', 7: '0171090503', 8: '3649494936', 9: '064949291e', '.': '0060600000', ',': '0050300000', '’': '0005030000', "'": '0005030000', '-': '0808080808', ' ': '0000000000' };

function wrap(text: string, columns: number, rows: number) {
  const lines: string[] = ['']; for (const word of text.toUpperCase().split(' ')) { const last = lines[lines.length - 1]; if (last && last.length + 1 + word.length > columns) lines.push(word); else lines[lines.length - 1] = last ? `${last} ${word}` : word; }
  return lines.slice(0, rows);
}
/** A changeable message sign. The text is also real text, for screen readers and copy and paste. */
export function MessageSign({ lines, columns = 26 }: { lines: string[]; columns?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null); const still = useStill(); const rows = 3; const wide = columns * 6 + 3; const tall = rows * 10 + 1;
  const text = lines.flatMap(line => wrap(line, columns, rows)).slice(0, rows); const key = text.join('\n');
  useEffect(() => {
    const element = canvas.current!; const draw = element.getContext('2d')!; const dot = 8; element.width = wide * dot; element.height = tall * dot;
    const lit = new Set<number>(); const top = Math.floor((rows - text.length) * 5) + 2;
    text.forEach((line, row) => { const start = Math.floor((wide - line.length * 6 + 1) / 2); [...line].forEach((char, i) => { const glyph = GLYPHS[char] ?? GLYPHS[' ']; for (let col = 0; col < 5; col++) { const bits = parseInt(glyph.slice(col * 2, col * 2 + 2), 16); for (let bit = 0; bit < 7; bit++) if (bits >> bit & 1) lit.add((top + row * 10 + bit) * wide + start + i * 6 + col); } }); });
    let frame = 0; const began = performance.now();
    const paint = (now: number) => {
      const reach = still ? wide : (now - began) / 520 * wide; draw.clearRect(0, 0, element.width, element.height);
      for (let y = 0; y < tall; y++) for (let x = 0; x < wide; x++) { const on = lit.has(y * wide + x) && x <= reach; draw.fillStyle = on ? '#ffbe3d' : '#2a2620'; draw.beginPath(); draw.arc((x + .5) * dot, (y + .5) * dot, on ? 3.5 : 2.1, 0, 7); draw.fill(); }
      if (reach < wide) frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint); return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, still, wide, tall]);
  return <div className="cms"><canvas ref={canvas} aria-hidden="true" style={{ aspectRatio: `${wide} / ${tall}` }} /><h1 className="sr">{lines[0]}</h1><p className="sr" role="status">{lines.slice(1).join(' ')}</p></div>;
}

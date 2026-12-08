export function mountRoundMap(viewport, onPoint, onDetail) {
  const surface = viewport.querySelector('.round-map-surface');
  const image = surface.querySelector('img');
  const pointers = new Map();
  let width = 0;
  let height = 0;
  let scale = 1;
  let x = 0;
  let y = 0;
  let viewportWidth = 0;
  let viewportHeight = 0;
  let gesture;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const position = event => {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  function draw() {
    const overflowX = width * scale - viewportWidth;
    const overflowY = height * scale - viewportHeight;
    x = overflowX > 0 ? clamp(x, -overflowX, 0) : -overflowX / 2;
    y = overflowY > 0 ? clamp(y, -overflowY, 0) : -overflowY / 2;
    surface.style.width = width * scale + 'px';
    surface.style.height = height * scale + 'px';
    surface.style.transform = `translate(${x}px, ${y}px)`;
    if (width && height) onDetail({ x, y, width: width * scale, height: height * scale, viewportWidth, viewportHeight });
  }
  function resize() {
    if (!image.naturalWidth) return;
    const centerX = width ? (viewportWidth / 2 - x) / (width * scale) : .5;
    const centerY = height ? (viewportHeight / 2 - y) / (height * scale) : .5;
    viewportWidth = viewport.clientWidth;
    viewportHeight = viewport.clientHeight;
    const fit = Math.min(viewportWidth / image.naturalWidth, viewportHeight / image.naturalHeight);
    width = fit * image.naturalWidth;
    height = fit * image.naturalHeight;
    x = viewportWidth / 2 - centerX * width * scale;
    y = viewportHeight / 2 - centerY * height * scale;
    draw();
  }
  function zoomTo(factor, from, to = from) {
    const next = clamp(scale * factor, 1, 16);
    x = to.x - (from.x - x) * next / scale;
    y = to.y - (from.y - y) * next / scale;
    scale = next;
    draw();
  }
  const center = () => ({ x: viewportWidth / 2, y: viewportHeight / 2 });
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function place(p) {
    const normalized = { x: (p.x - x) / (width * scale), y: (p.y - y) / (height * scale) };
    if (normalized.x >= 0 && normalized.x <= 1 && normalized.y >= 0 && normalized.y <= 1) onPoint(normalized);
  }
  viewport.addEventListener('wheel', event => {
    event.preventDefault();
    zoomTo(Math.exp(clamp(-event.deltaY * (event.deltaMode ? .035 : .002), -.7, .7)), position(event));
  }, { passive: false });
  viewport.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    const p = position(event);
    viewport.setPointerCapture(event.pointerId);
    if (!pointers.size) gesture = { start: p, moved: false };
    else gesture.moved = true;
    pointers.set(event.pointerId, p);
  });
  viewport.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const before = [...pointers.values()];
    const previous = pointers.get(event.pointerId);
    const p = position(event);
    pointers.set(event.pointerId, p);
    if (pointers.size === 2) {
      const after = [...pointers.values()];
      zoomTo(distance(...after) / Math.max(distance(...before), 1), midpoint(...before), midpoint(...after));
      return;
    }
    if (!gesture.moved && distance(p, gesture.start) <= 5) return;
    const origin = gesture.moved ? previous : gesture.start;
    gesture.moved = true;
    x += p.x - origin.x;
    y += p.y - origin.y;
    draw();
  });
  function release(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (event.type === 'pointerup' && !pointers.size && !gesture.moved && distance(position(event), gesture.start) <= 5) place(position(event));
  }
  viewport.addEventListener('pointerup', release);
  viewport.addEventListener('pointercancel', release);
  viewport.addEventListener('lostpointercapture', release);
  viewport.addEventListener('keydown', event => {
    const steps = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
    const step = steps[event.key];
    if (step) {
      x += step[0];
      y += step[1];
      draw();
    } else if (['+', '='].includes(event.key)) zoomTo(1.5, center());
    else if (event.key === '-') zoomTo(1 / 1.5, center());
    else if (event.key === 'Enter' || event.key === ' ') place(center());
    else return;
    event.preventDefault();
  });
  const observer = new ResizeObserver(resize);
  observer.observe(viewport);
  image.addEventListener('load', resize);
  resize();
  return {
    zoom: factor => zoomTo(factor, center()),
    centerOn(point) {
      x = viewportWidth / 2 - point.x * width * scale;
      y = viewportHeight / 2 - point.y * height * scale;
      draw();
    },
    destroy: () => observer.disconnect()
  };
}

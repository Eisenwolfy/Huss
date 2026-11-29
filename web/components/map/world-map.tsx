"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { MinusIcon, PlusIcon, RouteIcon, ScanIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { countryFlag, countryName } from "@/lib/countries";
import { requirementLabel, type VisaRequirement } from "@/lib/visa/schema";
import type { TravelRule } from "@/lib/visa/types";

type RawShape = {
  code: string | null;
  d: string;
  box: [number, number, number, number];
  bounds: [number, number, number, number];
  center: [number, number];
};
type Shape = RawShape & { path: Path2D };
type MapData = { width: number; height: number; countries: Shape[] };
type View = { k: number; x: number; y: number };

export type WorldMapHandle = { showTrip: () => void };

const WHOLE: View = { k: 1, x: 0, y: 0 };
const MAX_ZOOM = 40;
// below this gap the map only avoids the list, so it never gets squeezed tiny
const MIN_GAP = 560;
const FINE_FROM_ZOOM = 2.2;
const FLY_MS = 650;

const requests = new Map<string, Promise<MapData>>();
function loadMap(name: string) {
  let request = requests.get(name);
  if (!request) {
    request = fetch(`/map/${name}.json`)
      .then((response) => {
        if (!response.ok) throw new Error("Map failed to load");
        return response.json() as Promise<{ width: number; height: number; countries: RawShape[] }>;
      })
      .then((data) => ({
        ...data,
        countries: data.countries.map((shape) => ({ ...shape, path: new Path2D(shape.d) })),
      }));
    requests.set(name, request);
  }
  return request;
}

const fillVariable: Record<VisaRequirement, string> = {
  visa_free: "--hus-map-free",
  eta: "--hus-map-permit",
  visa_on_arrival: "--hus-map-arrival",
  e_visa: "--hus-map-online",
  visa_required: "--hus-map-required",
};

type Palette = Record<VisaRequirement | "sea" | "nodata" | "home" | "ink" | "accent" | "paper", string>;

function readPalette(element: Element): Palette {
  const style = getComputedStyle(element);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const probe = document.createElement("span");
  probe.style.display = "none";
  element.append(probe);
  const resolve = (name: string) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color || read(name);
  };
  const palette = {
    sea: resolve("--hus-map-sea"),
    nodata: resolve("--hus-map-nodata"),
    home: resolve("--hus-map-home"),
    ink: resolve("--hus-ink"),
    accent: resolve("--hus-accent"),
    paper: resolve("--ui-background"),
    visa_free: resolve(fillVariable.visa_free),
    eta: resolve(fillVariable.eta),
    visa_on_arrival: resolve(fillVariable.visa_on_arrival),
    e_visa: resolve(fillVariable.e_visa),
    visa_required: resolve(fillVariable.visa_required),
  };
  probe.remove();
  return palette;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function WorldMap({
  ref,
  homes,
  rules,
  focused,
  selected,
  only,
  wideInset,
  onFocus,
}: {
  ref?: Ref<WorldMapHandle>;
  homes: readonly string[];
  rules: Readonly<Record<string, TravelRule>>;
  focused: string | null;
  selected: readonly string[];
  only: VisaRequirement | null;
  wideInset?: { left: number; right: number };
  onFocus: (code: string) => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLParagraphElement>(null);

  const coarse = useRef<MapData | null>(null);
  const fine = useRef<MapData | null>(null);
  const view = useRef<View>(WHOLE);
  const size = useRef({ width: 0, height: 0, density: 1 });
  const palette = useRef<Palette | null>(null);
  const hover = useRef<string | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ moved: boolean; pinch: number | null }>({ moved: false, pinch: null });
  const flight = useRef(0);
  const queued = useRef(0);
  const hit = useRef<CanvasRenderingContext2D | null>(null);

  const props = useRef({ homes, rules, focused, selected, only, wideInset, onFocus });
  useEffect(() => {
    props.current = { homes, rules, focused, selected, only, wideInset, onFocus };
  });

  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tip, setTip] = useState<string | null>(null);

  function base() {
    const map = coarse.current;
    const { width, height } = size.current;
    if (!map || !width) return { scale: 1, left: 0, top: 0 };
    const inset = width >= 1024 ? props.current.wideInset : undefined;
    const right = Math.min(inset?.right ?? 0, width / 2);
    const gapLeft = inset && width - right - inset.left >= MIN_GAP ? inset.left : 0;
    const room = width - right - gapLeft;
    const scale = Math.min(room / map.width, height / map.height);
    return {
      scale,
      left: gapLeft + (room - map.width * scale) / 2,
      top: (height - map.height * scale) / 2,
    };
  }

  function toMap(clientX: number, clientY: number) {
    const bounds = canvasRef.current!.getBoundingClientRect();
    const { scale, left, top } = base();
    const { k, x, y } = view.current;
    return {
      x: ((clientX - bounds.left - left) / scale - x) / k,
      y: ((clientY - bounds.top - top) / scale - y) / k,
    };
  }

  function limit(next: View): View {
    const map = coarse.current;
    if (!map) return next;
    const k = clamp(next.k, 1, MAX_ZOOM);
    return {
      k,
      x: clamp(next.x, map.width - map.width * k, 0),
      y: clamp(next.y, map.height - map.height * k, 0),
    };
  }

  function shapeOf(code: string | null) {
    if (!code) return undefined;
    return (
      fine.current?.countries.find((shape) => shape.code === code) ??
      coarse.current?.countries.find((shape) => shape.code === code)
    );
  }

  function viewOfBox([x0, y0, x1, y1]: readonly number[], fill: number): View {
    const map = coarse.current!;
    const k = clamp(
      fill * Math.min(map.width / Math.max(x1 - x0, 1), map.height / Math.max(y1 - y0, 1)),
      1,
      MAX_ZOOM,
    );
    const { scale, left, top } = base();
    const { width, height } = size.current;
    const wide = width >= 1024;
    const inset = wide ? props.current.wideInset : undefined;
    const centerX = ((inset?.left ?? 0) + width - (inset?.right ?? 0)) / 2;
    const centerY = (wide ? 0.5 : 0.3) * height;
    return limit({
      k,
      x: (centerX - left) / scale - (k * (x0 + x1)) / 2,
      y: (centerY - top) / scale - (k * (y0 + y1)) / 2,
    });
  }

  function paint() {
    queued.current = 0;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const map = coarse.current;
    const colors = palette.current;
    if (!canvas || !context || !map || !colors) return;

    const { width, height, density } = size.current;
    const { scale, left, top } = base();
    const { k, x, y } = view.current;
    const { homes, rules, focused, selected, only } = props.current;
    const zoom = scale * k;

    context.setTransform(density, 0, 0, density, 0, 0);
    context.fillStyle = colors.sea;
    context.fillRect(0, 0, width, height);
    context.setTransform(
      density * zoom,
      0,
      0,
      density * zoom,
      density * (left + x * scale),
      density * (top + y * scale),
    );

    const seen = [
      -(left / scale + x) / k,
      -(top / scale + y) / k,
      ((width - left) / scale - x) / k,
      ((height - top) / scale - y) / k,
    ];
    const detail = fine.current && k >= FINE_FROM_ZOOM ? fine.current : map;
    const onScreen = detail.countries.filter(
      ({ bounds }) =>
        bounds[2] >= seen[0] && bounds[0] <= seen[2] && bounds[3] >= seen[1] && bounds[1] <= seen[3],
    );

    const colorOf = (code: string | null) => {
      if (code && homes.includes(code)) return colors.home;
      const rule = code ? rules[code] : undefined;
      return rule ? colors[rule.requirement] : colors.nodata;
    };
    const dimmed = (code: string | null) => {
      const rule = code ? rules[code] : undefined;
      return Boolean(only && rule && rule.requirement !== only);
    };

    context.lineJoin = "round";
    context.lineWidth = 0.8 / zoom;
    context.strokeStyle = colors.paper;
    for (const shape of onScreen) {
      context.globalAlpha = dimmed(shape.code) ? 0.25 : 1;
      context.fillStyle = colorOf(shape.code);
      context.fill(shape.path);
      context.globalAlpha = 1;
      context.stroke(shape.path);
    }

    const dots = (fine.current ?? map).countries.filter(
      (shape) =>
        shape.code &&
        (rules[shape.code] || selected.includes(shape.code)) &&
        Math.max(shape.box[2] - shape.box[0], shape.box[3] - shape.box[1]) * zoom < 9,
    );
    for (const shape of dots) {
      context.globalAlpha = dimmed(shape.code) ? 0.25 : 1;
      context.beginPath();
      context.arc(shape.center[0], shape.center[1], 4.5 / zoom, 0, Math.PI * 2);
      context.fillStyle = colorOf(shape.code);
      context.fill();
      context.lineWidth = 1.5 / zoom;
      context.strokeStyle = colors.paper;
      context.stroke();
    }
    context.globalAlpha = 1;

    const outline = (code: string | null, color: string, widthPx: number) => {
      const shape = detail.countries.find((item) => item.code === code) ?? shapeOf(code);
      if (!shape) return;
      context.lineWidth = widthPx / zoom;
      context.strokeStyle = color;
      context.stroke(shape.path);
    };
    if (hover.current && hover.current !== focused) outline(hover.current, colors.ink, 1.5);
    for (const code of selected) outline(code, colors.accent, 3);
    if (focused) outline(focused, colors.ink, 3);

    const stops = [homes[0], ...selected]
      .map((code) => shapeOf(code)?.center)
      .filter((point): point is [number, number] => Boolean(point));
    if (stops.length > 1) {
      context.setLineDash([6 / zoom, 6 / zoom]);
      context.lineWidth = 2.5 / zoom;
      context.lineCap = "round";
      context.strokeStyle = colors.accent;
      context.beginPath();
      for (let index = 1; index < stops.length; index += 1) {
        const [ax, ay] = stops[index - 1];
        const [bx, by] = stops[index];
        const lift = Math.hypot(bx - ax, by - ay) * 0.18;
        context.moveTo(ax, ay);
        context.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 - lift, bx, by);
      }
      context.stroke();
      context.setLineDash([]);
    }

    selected.forEach((code, index) => {
      const center = shapeOf(code)?.center;
      if (!center) return;
      const radius = 11 / zoom;
      context.beginPath();
      context.arc(center[0], center[1], radius, 0, Math.PI * 2);
      context.fillStyle = colors.accent;
      context.fill();
      context.lineWidth = 2.5 / zoom;
      context.strokeStyle = colors.paper;
      context.stroke();
      context.fillStyle = colors.paper;
      context.font = `800 ${13 / zoom}px ${getComputedStyle(canvas).fontFamily}`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(String(index + 1), center[0], center[1] + 0.5 / zoom);
    });
  }

  function repaint() {
    if (!queued.current) queued.current = requestAnimationFrame(paint);
  }

  function flyTo(target: View) {
    cancelAnimationFrame(flight.current);
    const from = view.current;
    const started = performance.now();
    const step = (now: number) => {
      const t = easeOut(clamp((now - started) / FLY_MS, 0, 1));
      const k = from.k * (target.k / from.k) ** t;
      const centerOf = (v: View, axis: "x" | "y", extent: number) => (extent / 2 - v[axis]) / v.k;
      const map = coarse.current!;
      const cx = centerOf(from, "x", map.width) + (centerOf(target, "x", map.width) - centerOf(from, "x", map.width)) * t;
      const cy = centerOf(from, "y", map.height) + (centerOf(target, "y", map.height) - centerOf(from, "y", map.height)) * t;
      view.current = limit({ k, x: map.width / 2 - cx * k, y: map.height / 2 - cy * k });
      paint();
      if (t < 1) flight.current = requestAnimationFrame(step);
    };
    flight.current = requestAnimationFrame(step);
  }

  function zoomBy(factor: number, clientX?: number, clientY?: number) {
    const map = coarse.current;
    if (!map) return;
    cancelAnimationFrame(flight.current);
    const bounds = canvasRef.current!.getBoundingClientRect();
    const point = toMap(
      clientX ?? bounds.left + bounds.width / 2,
      clientY ?? bounds.top + bounds.height / 2,
    );
    const from = view.current;
    const k = clamp(from.k * factor, 1, MAX_ZOOM);
    view.current = limit({
      k,
      x: from.x + point.x * (from.k - k),
      y: from.y + point.y * (from.k - k),
    });
    repaint();
  }

  function showTrip() {
    const boxes = [props.current.homes[0], ...props.current.selected]
      .map((code) => shapeOf(code)?.box)
      .filter((box): box is RawShape["box"] => Boolean(box));
    if (boxes.length === 0 || !coarse.current) return flyTo(WHOLE);
    flyTo(
      viewOfBox(
        [
          Math.min(...boxes.map((box) => box[0])),
          Math.min(...boxes.map((box) => box[1])),
          Math.max(...boxes.map((box) => box[2])),
          Math.max(...boxes.map((box) => box[3])),
        ],
        0.75,
      ),
    );
  }
  useImperativeHandle(ref, () => ({ showTrip }));

  function codeAt(clientX: number, clientY: number) {
    const map = coarse.current;
    if (!map) return null;
    hit.current ??= document.createElement("canvas").getContext("2d");
    const point = toMap(clientX, clientY);
    const zoom = base().scale * view.current.k;
    const { rules, selected } = props.current;

    const reach = 9 / zoom;
    for (const shape of (fine.current ?? map).countries) {
      if (!shape.code || !(rules[shape.code] || selected.includes(shape.code))) continue;
      if (Math.max(shape.box[2] - shape.box[0], shape.box[3] - shape.box[1]) * zoom >= 9) continue;
      if (Math.hypot(shape.center[0] - point.x, shape.center[1] - point.y) <= reach) return shape.code;
    }
    const detail = fine.current && view.current.k >= FINE_FROM_ZOOM ? fine.current : map;
    for (const shape of detail.countries) {
      const [x0, y0, x1, y1] = shape.bounds;
      if (point.x < x0 || point.x > x1 || point.y < y0 || point.y > y1) continue;
      if (hit.current?.isPointInPath(shape.path, point.x, point.y)) return shape.code;
    }
    return null;
  }

  useEffect(() => {
    let cancelled = false;
    loadMap("world-110m").then(
      (data) => {
        if (cancelled) return;
        coarse.current = data;
        setReady(true);
        repaint();
        loadMap("world-50m").then((detail) => {
          if (cancelled) return;
          fine.current = detail;
          repaint();
        });
      },
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
      cancelAnimationFrame(flight.current);
      cancelAnimationFrame(queued.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once
  }, []);

  useEffect(() => {
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (!frame || !canvas) return;

    const fit = () => {
      const density = Math.min(window.devicePixelRatio || 1, 2.5);
      const { width, height } = frame.getBoundingClientRect();
      size.current = { width, height, density };
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      palette.current = readPalette(frame);
      paint();
    };
    fit();

    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", fit);

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomBy(Math.exp(-event.deltaY * (event.ctrlKey ? 0.012 : 0.0018)), event.clientX, event.clientY);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      observer.disconnect();
      scheme.removeEventListener("change", fit);
      canvas.removeEventListener("wheel", onWheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- wired once
  }, []);

  useEffect(() => {
    repaint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homes, rules, selected, only, ready]);

  useEffect(() => {
    if (!ready) return;
    const shape = shapeOf(focused);
    if (shape) flyTo(viewOfBox(shape.box, 0.42));
    else repaint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, ready]);

  if (failed) {
    return (
      <p role="alert" className="p-6 text-sm">
        The map could not be loaded. You can still search for a country by name.
      </p>
    );
  }

  function describe(code: string) {
    const rule = props.current.rules[code];
    if (props.current.homes.includes(code)) return `${countryFlag(code)} ${countryName(code)} · home`;
    return `${countryFlag(code)} ${countryName(code)} · ${rule ? requirementLabel[rule.requirement] : "no data yet"}`;
  }

  return (
    <div ref={frameRef} className="relative size-full overflow-hidden bg-(--hus-map-sea)">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="World map. Use the search box to choose a country."
        tabIndex={0}
        className="size-full cursor-grab touch-none outline-offset-[-3px] select-none active:cursor-grabbing"
        onKeyDown={(event) => {
          const map = coarse.current;
          if (!map) return;
          const step = 60 / view.current.k;
          const moves: Record<string, View> = {
            ArrowLeft: { ...view.current, x: view.current.x + step * view.current.k },
            ArrowRight: { ...view.current, x: view.current.x - step * view.current.k },
            ArrowUp: { ...view.current, y: view.current.y + step * view.current.k },
            ArrowDown: { ...view.current, y: view.current.y - step * view.current.k },
          };
          if (moves[event.key]) {
            event.preventDefault();
            view.current = limit(moves[event.key]);
            repaint();
          } else if (event.key === "+" || event.key === "=") zoomBy(1.5);
          else if (event.key === "-") zoomBy(1 / 1.5);
          else if (event.key === "0") flyTo(WHOLE);
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          gesture.current = { moved: pointers.current.size > 1, pinch: null };
          cancelAnimationFrame(flight.current);
        }}
        onPointerMove={(event) => {
          const before = pointers.current.get(event.pointerId);
          if (!before) {
            const code = codeAt(event.clientX, event.clientY);
            if (code !== hover.current) {
              hover.current = code;
              setTip(code ? describe(code) : null);
              repaint();
            }
            const bounds = event.currentTarget.getBoundingClientRect();
            if (tipRef.current) {
              tipRef.current.style.transform = `translate(${event.clientX - bounds.left}px, ${event.clientY - bounds.top - 14}px) translate(-50%, -100%)`;
            }
            return;
          }

          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          const touches = [...pointers.current.values()];
          const { scale } = base();

          if (touches.length === 2) {
            const spread = Math.hypot(touches[0].x - touches[1].x, touches[0].y - touches[1].y);
            if (gesture.current.pinch) {
              zoomBy(
                spread / gesture.current.pinch,
                (touches[0].x + touches[1].x) / 2,
                (touches[0].y + touches[1].y) / 2,
              );
            }
            gesture.current = { moved: true, pinch: spread };
            return;
          }

          const dx = event.clientX - before.x;
          const dy = event.clientY - before.y;
          if (!gesture.current.moved && Math.hypot(dx, dy) < 4) {
            pointers.current.set(event.pointerId, before);
            return;
          }
          gesture.current.moved = true;
          view.current = limit({
            k: view.current.k,
            x: view.current.x + dx / scale,
            y: view.current.y + dy / scale,
          });
          repaint();
        }}
        onPointerUp={(event) => {
          const wasPress = pointers.current.has(event.pointerId) && !gesture.current.moved;
          pointers.current.delete(event.pointerId);
          gesture.current.pinch = null;
          if (!wasPress) return;
          const code = codeAt(event.clientX, event.clientY);
          if (code && props.current.rules[code]) props.current.onFocus(code);
        }}
        onPointerCancel={(event) => {
          pointers.current.delete(event.pointerId);
          gesture.current.pinch = null;
        }}
        onPointerLeave={() => {
          if (hover.current) {
            hover.current = null;
            setTip(null);
            repaint();
          }
        }}
        onDoubleClick={(event) => zoomBy(2, event.clientX, event.clientY)}
      />

      {!ready ? (
        <p
          role="status"
          className="absolute inset-0 flex items-center justify-center text-sm font-bold text-(--ui-muted-foreground)"
        >
          Unfolding the map…
        </p>
      ) : null}

      <p
        ref={tipRef}
        aria-hidden="true"
        hidden={!tip}
        className="pointer-events-none absolute top-0 left-0 z-10 rounded-full bg-(--hus-ink) px-3 py-1 text-xs font-bold whitespace-nowrap text-(--hus-paper)"
      >
        {tip}
      </p>

      <div
        role="group"
        aria-label="Map view"
        className="absolute start-4 bottom-4 flex gap-1.5 max-lg:hidden"
      >
        <Button aria-label="Zoom in" onClick={() => zoomBy(1.8)}>
          <PlusIcon aria-hidden="true" className="size-4" />
        </Button>
        <Button aria-label="Zoom out" onClick={() => zoomBy(1 / 1.8)}>
          <MinusIcon aria-hidden="true" className="size-4" />
        </Button>
        <Button aria-label="Show my whole trip" onClick={showTrip}>
          <RouteIcon aria-hidden="true" className="size-4" />
        </Button>
        <Button aria-label="Show the whole world" onClick={() => flyTo(WHOLE)}>
          <ScanIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </div>
  );
}

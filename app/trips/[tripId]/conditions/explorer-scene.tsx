'use client';

/**
 * The three.js half of the explorer. Loaded with a dynamic import from
 * explorer.tsx and never rendered on the server.
 *
 * Everything drawn is a value from the explorer route:
 *
 *   surface     the height grid, one vertex per sample, nothing smoothed
 *   white       fragments above the selected month's snow line (a two-colour
 *               lookup on height; there is no image texture)
 *   lines       marching-squares contours computed on the server over the
 *               same grid: snow line, village level, lowest and highest lift
 *   markers     one per day of the leg, coloured by the day's worst need
 *
 * A leg with no terrain draws its lowest-to-highest band as a flat slab and
 * is labelled a schematic. No trees, buildings, sky or ground plane.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Edges, Line, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { DayStatus, Explorer, ExplorerStop } from '../../../../src/data/explorer.js';
import { STEM_KM, chainSegments, heightAt, markerPosition, tileMonth, viewTarget, type Placed } from './explorer-geometry.js';

export interface SceneColors {
  status: Record<DayStatus, string>;
  background: string;
  ground: string;
  snow: string;
  snowLine: string;
  level: string;
  village: string;
}

export interface SceneProps {
  data: Explorer;
  placed: Placed[];
  /** The stop the slider is on. */
  stop: ExplorerStop;
  colors: SceneColors;
  /** Bumped by the reset-view button. */
  resetTick: number;
  onPick: (index: number) => void;
}

type TerrainScene = Extract<Placed['scene'], { kind: 'terrain' }>;
type SchematicScene = Extract<Placed['scene'], { kind: 'schematic' }>;

/** Camera position relative to what it looks at: from the south, above. Kilometres. */
const DEFAULT_OFFSET = new THREE.Vector3(0, 7.5, 13);
/** A contour is lifted this far off the surface so it is not half buried in it. */
const LINE_LIFT_KM = 0.02;

interface Tag { key: string; at: [number, number, number]; text: string; className: string }

export default function ExplorerScene({ data, placed, stop, colors, resetTick, onPick }: SceneProps) {
  const exag = data.vertical_exaggeration;
  const current = placed.find((p) => p.leg_id === stop.leg_id) ?? null;
  const target = current ? viewTarget(current, exag) : null;
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    document.body.style.cursor = hover === null ? '' : 'pointer';
    return () => { document.body.style.cursor = ''; };
  }, [hover]);

  // Text over the scene is ordinary DOM beside the canvas, moved each frame to
  // where its point projects. North on each tile, the schematic's label, and
  // the date of the selected and the hovered marker.
  const tags = useMemo(() => {
    const out: Tag[] = [];
    for (const p of placed) {
      if (p.scene.kind === 'terrain') {
        const g = p.scene.grid;
        out.push({ key: `n-${p.leg_id}`, at: [p.x, (heightAt(g, 0, g.half_m) * exag) / 1000, -g.half_m / 1000], text: 'N', className: 'ex-tag' });
      } else {
        out.push({
          key: `s-${p.leg_id}`, at: [p.x, (p.scene.highest_m * exag) / 1000 + 0.3, 0], className: 'ex-tag ex-tag-wide',
          text: `Schematic, not terrain: ${p.scene.lowest_m}-${p.scene.highest_m} m band`,
        });
      }
      for (const s of p.stops) {
        if (s.index !== stop.index && s.index !== hover) continue;
        const [x, y, z] = markerPosition(p, s, exag);
        out.push({ key: `d-${s.day_id}`, at: [x, y + 0.32, z], text: `${Number(s.date.slice(8, 10))} ${MON[s.month - 1]}`, className: 'ex-tag ex-tag-day' });
      }
    }
    return out;
  }, [placed, exag, stop.index, hover]);
  const tagEls = useRef(new Map<string, HTMLSpanElement>());

  return (
    <div className="ex-scene">
      <Canvas frameloop="demand" dpr={[1, 2]} camera={{ fov: 38, near: 0.1, far: 400, position: [0, 10, 14] }}>
        <color attach="background" args={[colors.background]} />
        <ambientLight intensity={0.85} />
        <directionalLight position={[-9, 9, -5]} intensity={3.2} />
        {placed.map((p) => (
          <group key={p.leg_id} position={[p.x, 0, 0]}>
            {p.scene.kind === 'terrain'
              ? <Terrain scene={p.scene} exag={exag} month={tileMonth(p, stop)} colors={colors} />
              : <Schematic scene={p.scene} exag={exag} month={tileMonth(p, stop)} colors={colors} />}
          </group>
        ))}
        {placed.map((p) => p.stops.map((s) => (
          <Marker key={s.day_id} placed={p} stop={s} exag={exag} selected={s.index === stop.index} hover={s.index === hover}
            color={colors.status[s.status]} onPick={onPick}
            onHover={(on) => setHover((h) => (on ? s.index : h === s.index ? null : h))} />
        )))}
        <Rig target={target} legId={current?.leg_id ?? null} resetTick={resetTick} />
        <TagProjector tags={tags} els={tagEls} />
      </Canvas>
      {tags.map((t) => (
        <span key={t.key} className={t.className} ref={(el) => { if (el) tagEls.current.set(t.key, el); else tagEls.current.delete(t.key); }}>{t.text}</span>
      ))}
    </div>
  );
}

/** Moves each tag to where its point is on screen. Runs with every rendered frame, so it follows the camera. */
function TagProjector({ tags, els }: { tags: Tag[]; els: { current: Map<string, HTMLSpanElement> } }) {
  const invalidate = useThree((s) => s.invalidate);
  const v = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => { invalidate(); }, [tags, invalidate]);
  useFrame(({ camera, size }) => {
    for (const t of tags) {
      const el = els.current.get(t.key);
      if (!el) continue;
      v.set(t.at[0], t.at[1], t.at[2]).project(camera);
      el.style.visibility = v.z > 1 ? 'hidden' : 'visible';
      el.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px)`;
    }
  });
  return null;
}

/** Ground metres (east, north) and a height in metres to tile-local world km. */
const local = (eastM: number, northM: number, heightM: number, exag: number): [number, number, number] =>
  [eastM / 1000, (heightM * exag) / 1000, -northM / 1000];

function Terrain({ scene, exag, month, colors }: { scene: TerrainScene; exag: number; month: number; colors: SceneColors }) {
  const g = scene.grid;
  const invalidate = useThree((s) => s.invalidate);

  const geometry = useMemo(() => {
    const positions = new Float32Array(g.n * g.n * 3);
    const uvs = new Float32Array(g.n * g.n * 2);
    const span = g.max_m - g.min_m || 1;
    for (let r = 0; r < g.n; r++) {
      for (let c = 0; c < g.n; c++) {
        const i = r * g.n + c, h = g.heights[i];
        positions.set(local(-g.half_m + c * g.cell_m, -g.half_m + r * g.cell_m, h, exag), i * 3);
        uvs[i * 2] = c / (g.n - 1);
        uvs[i * 2 + 1] = (h - g.min_m) / span; // v is height: the snow lookup reads it
      }
    }
    const index: number[] = [];
    for (let r = 0; r < g.n - 1; r++) {
      for (let c = 0; c < g.n - 1; c++) {
        const a = r * g.n + c, b = a + 1, d = a + g.n, e = d + 1;
        index.push(a, b, d, b, e, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    return geo;
  }, [g, exag]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  // Two texels, ground below and snow above, sampled without filtering: the
  // boundary sits at v = 0.5, and the offset slides the month's snow line onto
  // it. Per fragment, so the edge follows the contour and not the 100 m cells.
  const lookup = useMemo(() => {
    const px = (hex: string) => { const c = new THREE.Color(hex).convertLinearToSRGB(); return [c.r * 255, c.g * 255, c.b * 255, 255]; };
    const t = new THREE.DataTexture(new Uint8Array([...px(colors.ground), ...px(colors.snow)]), 1, 2);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  }, [colors.ground, colors.snow]);
  useEffect(() => () => lookup.dispose(), [lookup]);

  const snow = scene.snow.find((s) => s.month === month) ?? null;
  useEffect(() => {
    // No snow line for the month: nothing is shaded white.
    lookup.offset.y = snow ? 0.5 - (snow.level_m - g.min_m) / (g.max_m - g.min_m || 1) : -2;
    invalidate();
  }, [lookup, snow, g, invalidate]);

  return (
    <>
      <mesh geometry={geometry}>
        <meshStandardMaterial map={lookup} roughness={1} metalness={0} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={1} />
      </mesh>
      {snow && <Contour segments={snow.segments} levelM={snow.level_m} exag={exag} color={colors.snowLine} width={2.5} dashed={snow.estimated} />}
      {scene.village && <Contour segments={scene.village.segments} levelM={scene.village.level_m} exag={exag} color={colors.village} width={1.5} />}
      {scene.lowest_lift && <Contour segments={scene.lowest_lift.segments} levelM={scene.lowest_lift.level_m} exag={exag} color={colors.level} width={1.2} />}
      {scene.highest_lift && <Contour segments={scene.highest_lift.segments} levelM={scene.highest_lift.level_m} exag={exag} color={colors.level} width={1.2} />}
    </>
  );
}

function Contour({ segments, levelM, exag, color, width, dashed = false }: {
  segments: [number, number, number, number][]; levelM: number; exag: number; color: string; width: number; dashed?: boolean;
}) {
  const lines = useMemo(() => chainSegments(segments).map((line) =>
    line.map(([e, n]) => { const p = local(e, n, levelM, exag); p[1] += LINE_LIFT_KM; return p; })), [segments, levelM, exag]);
  return (
    <>
      {lines.map((points, i) => (
        <Line key={i} points={points} color={color} lineWidth={width} dashed={dashed} dashSize={0.18} gapSize={0.12} />
      ))}
    </>
  );
}

/**
 * A matched resort with no terrain: its band from lowest to highest lift as a
 * flat slab, white above the month's snow line. Its tag says "Schematic, not
 * terrain" over the slab itself, so a screenshot cannot pass it off as ground.
 */
function Schematic({ scene, exag, month, colors }: { scene: SchematicScene; exag: number; month: number; colors: SceneColors }) {
  const y = (m: number) => (m * exag) / 1000;
  const snow = scene.snow.find((s) => s.month === month) ?? null;
  const split = snow ? Math.min(scene.highest_m, Math.max(scene.lowest_m, snow.level_m)) : scene.highest_m;
  const W = 6, D = 0.3;
  const part = (fromM: number, toM: number, color: string) => toM > fromM && (
    <mesh position={[0, (y(fromM) + y(toM)) / 2, 0]}>
      <boxGeometry args={[W, y(toM) - y(fromM), D]} />
      {/* Unlit: a diagram, so its two colours are exactly the legend's and no shadow reads as relief. */}
      <meshBasicMaterial color={color} />
      <Edges color={colors.level} />
    </mesh>
  );
  return (
    <>
      {part(scene.lowest_m, split, colors.ground)}
      {part(split, scene.highest_m, colors.snow)}
      {snow && snow.level_m >= scene.lowest_m && snow.level_m <= scene.highest_m && (
        <Line points={[[-W / 2, y(snow.level_m), D / 2 + 0.02], [W / 2, y(snow.level_m), D / 2 + 0.02]]}
          color={colors.snowLine} lineWidth={2.5} dashed={snow.estimated} dashSize={0.18} gapSize={0.12} />
      )}
    </>
  );
}

function Marker({ placed, stop, exag, selected, hover, color, onPick, onHover }: {
  placed: Placed; stop: ExplorerStop; exag: number; selected: boolean; hover: boolean; color: string;
  onPick: (index: number) => void; onHover: (on: boolean) => void;
}) {
  const [x, y, z] = markerPosition(placed, stop, exag);
  // A lift-served ski day is the larger head; any other day on the leg the smaller.
  const radius = (stop.ski_day ? 0.17 : 0.1) * (selected ? 1.35 : 1);
  return (
    <group position={[x, y, z]}>
      <Line points={[[0, -STEM_KM, 0], [0, 0, 0]]} color={color} lineWidth={selected ? 3 : 1.5} />
      <mesh
        onClick={(e) => { e.stopPropagation(); onPick(stop.index); }}
        onPointerOver={(e) => { e.stopPropagation(); onHover(true); }}
        onPointerOut={() => onHover(false)}
      >
        <sphereGeometry args={[radius, 20, 14]} />
        <meshStandardMaterial color={color} roughness={0.6} metalness={0} emissive={color} emissiveIntensity={selected || hover ? 0.45 : 0.1} />
      </mesh>
      {selected && (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[radius + 0.09, 0.022, 8, 40]} />
          <meshBasicMaterial color={color} />
        </mesh>
      )}
    </group>
  );
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Orbit controls, and the flight between resorts. The camera looks at the
 * resort of the slider's day: a new leg or the reset button flies it to the
 * default view of that resort; within a leg it stays where the visitor put it. Touching the scene cancels
 * a flight in progress.
 */
function Rig({ target, legId, resetTick }: { target: [number, number, number] | null; legId: string | null; resetTick: number }) {
  // drei's OrbitControls instance: three-stdlib's, which has target and update().
  const controls = useRef<{ target: THREE.Vector3; update: () => void } | null>(null);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const flight = useRef<{ target: THREE.Vector3; position: THREE.Vector3 } | null>(null);
  const last = useRef<{ legId: string | null; resetTick: number }>({ legId: null, resetTick });
  const [tx, ty, tz] = target ?? [NaN, NaN, NaN];

  useEffect(() => {
    const c = controls.current;
    if (!c || Number.isNaN(tx)) return;
    const to = new THREE.Vector3(tx, ty, tz);
    const first = last.current.legId === null;
    const keepAngle = last.current.legId === legId && last.current.resetTick === resetTick;
    const offset = keepAngle ? camera.position.clone().sub(c.target) : DEFAULT_OFFSET.clone();
    if (first) {
      c.target.copy(to);
      camera.position.copy(to).add(offset);
      c.update();
    } else {
      flight.current = { target: to, position: to.clone().add(offset) };
    }
    last.current = { legId, resetTick };
    invalidate();
  }, [tx, ty, tz, legId, resetTick, camera, invalidate]);

  useFrame((_, dt) => {
    const f = flight.current, c = controls.current;
    if (!f || !c) return;
    const k = 1 - Math.exp(-4.5 * Math.min(dt, 0.05));
    c.target.lerp(f.target, k);
    camera.position.lerp(f.position, k);
    if (c.target.distanceTo(f.target) < 0.01 && camera.position.distanceTo(f.position) < 0.01) {
      c.target.copy(f.target);
      camera.position.copy(f.position);
      flight.current = null;
    }
    c.update();
    invalidate();
  });

  return (
    <OrbitControls
      ref={controls as never}
      makeDefault
      enableDamping={false}
      minDistance={2}
      maxDistance={45}
      maxPolarAngle={Math.PI / 2 - 0.03}
      onStart={() => { flight.current = null; }}
    />
  );
}

import * as THREE from 'three';
import { loadRunner, type Runner } from '../../twin/runner';
import type { PersonLook } from '../battle/looks';
import type { Run } from '../course/run';
import { colourOf, paceTint } from '../course/tints';

/** The course is laid out this long in the picture, however far it was: every run makes a picture of the same size. */
const LENGTH = 250;
/** Spots along it, evenly spaced. */
const SPOTS = 700;
/** How high the wall stands where I was slowest and fastest. */
const LOW = 1.6;
const HIGH = 9;
/** People are drawn this much bigger than the ground they run on, or they would be lost in it. */
const GIANT = 3.1;
/** Out and back on one road would stand in itself: everybody keeps this far to the right. */
const RIGHT = 1.1;
/** The first and last part of the scroll show the whole course from above. */
const DIVE = 0.14;
const RISE = 0.84;
const STRIDES_PER_SECOND = 1.36;
const PAPER = '#e7edef';

export interface Flight {
  /** Goes to this share of the scroll (0 to 1), softly. */
  to(share: number): void;
  run(on: boolean): void;
  close(): void;
}

export interface FlightOptions {
  look: PersonLook;
  /** Where the run before was when I had covered this share of the course, as a share of it; null when not known. */
  past: ((share: number) => number | null) | null;
  /** Told while it moves: the share of the course I am at, and whether the whole of it is shown. */
  onAt(share: number, whole: boolean): void;
}

const ease = (t: number) => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
};

/**
 * My course as a thing to fly along: a wall grows behind me as I run it, high and dark where I was fast, low and
 * pale where I was slow. It stands on white paper in a low sun, like a model on a table. Scrolling moves it.
 */
export async function createFlight(
  canvas: HTMLCanvasElement,
  run: Run,
  { look, past, onAt }: FlightOptions,
): Promise<Flight> {
  // The way, evenly spaced and smoothed: GPS shivers, and a camera that follows it must not.
  const total = run.metres;
  const [lng0, lat0] = run.points[0].at;
  const flat = run.points.map(
    ({ at: [lng, lat] }) =>
      new THREE.Vector2(
        (lng - lng0) * 111_320 * Math.cos((lat0 * Math.PI) / 180),
        (lat0 - lat) * 111_320,
      ),
  );
  const unit = LENGTH / total;
  let k = 0;
  const raw = Array.from({ length: SPOTS + 1 }, (_, i) => {
    const metres = (i / SPOTS) * total;
    while (k < run.points.length - 2 && run.points[k + 1].distance < metres)
      k++;
    const [a, b] = [run.points[k], run.points[k + 1] ?? run.points[k]];
    const t =
      b.distance > a.distance
        ? Math.min(
            Math.max((metres - a.distance) / (b.distance - a.distance), 0),
            1,
          )
        : 0;
    return {
      spot: flat[k].clone().lerp(flat[k + 1] ?? flat[k], t),
      pace: run.paces[k],
    };
  });
  const mean = <T>(i: number, reach: number, read: (at: number) => T) => {
    const found: T[] = [];
    for (let j = i - reach; j <= i + reach; j++)
      found.push(read(Math.min(Math.max(j, 0), SPOTS)));
    return found;
  };
  const way = raw.map((_, i) => {
    const near = mean(i, 3, (j) => raw[j].spot);
    return near
      .reduce((sum, spot) => sum.add(spot), new THREE.Vector2())
      .multiplyScalar(unit / near.length);
  });
  const headings = way.map((_, i) => {
    const step = way[Math.min(i + 4, SPOTS)]
      .clone()
      .sub(way[Math.max(i - 4, 0)]);
    return step.lengthSq() > 0 ? step.normalize() : new THREE.Vector2(0, -1);
  });
  const placed = way.map(
    (spot, i) =>
      new THREE.Vector2(
        spot.x - headings[i].y * RIGHT,
        spot.y + headings[i].x * RIGHT,
      ),
  );
  const tint = paceTint(
    raw.map((_, i) => {
      const near = mean(i, 5, (j) => raw[j].pace);
      return near.reduce((sum, pace) => sum + pace, 0) / near.length;
    }),
  );
  const [slow, fast] = tint.range;
  const tall = tint.values.map(
    (value) =>
      LOW +
      (HIGH - LOW) *
        (fast > slow
          ? Math.min(Math.max((value - slow) / (fast - slow), 0), 1)
          : 0.5),
  );

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PAPER);
  const haze = new THREE.Fog(PAPER, 60, 260);
  scene.fog = haze;

  const box = new THREE.Box2().setFromPoints(placed);
  const middle = box.getCenter(new THREE.Vector2());
  const extent = Math.max(box.getSize(new THREE.Vector2()).length(), 30);

  scene.add(new THREE.HemisphereLight('#f4faff', '#c4d0d6', 2.2));
  const sun = new THREE.DirectionalLight('#f6f9ff', 2.3);
  sun.position.set(
    middle.x - extent * 0.7,
    extent * 0.62,
    middle.y - extent * 0.5,
  );
  sun.target.position.set(middle.x, 0, middle.y);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.radius = 4;
  sun.shadow.normalBias = 0.06;
  const reach = extent * 0.62 + 12;
  Object.assign(sun.shadow.camera, {
    left: -reach,
    right: reach,
    top: reach,
    bottom: -reach,
    near: 1,
    far: extent * 3,
  });
  scene.add(sun, sun.target);

  const made: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    made.push(thing);
    return thing;
  };
  const floor = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(1600, 1600)),
    keep(new THREE.MeshStandardMaterial({ color: '#f2f6f7', roughness: 1 })),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(middle.x, 0, middle.y);
  floor.receiveShadow = true;
  scene.add(floor);

  /** A band along the way: `edge(i)` gives its two sides at spot i. */
  const band = (
    edge: (i: number) => [THREE.Vector3, THREE.Vector3],
    material: THREE.Material,
    colour?: (i: number) => THREE.Color,
  ) => {
    const spots: number[] = [];
    const colours: number[] = [];
    const faces: number[] = [];
    for (let i = 0; i <= SPOTS; i++) {
      const [one, other] = edge(i);
      spots.push(...one.toArray(), ...other.toArray());
      const shade = colour?.(i);
      if (shade) {
        // Paler at its foot, so the wall seems to come out of the paper.
        const foot = shade.clone().lerp(new THREE.Color('#ffffff'), 0.45);
        colours.push(...foot.toArray(), ...shade.toArray());
      }
      if (i < SPOTS) {
        const at = i * 2;
        faces.push(at, at + 1, at + 2, at + 1, at + 3, at + 2);
      }
    }
    const geometry = keep(new THREE.BufferGeometry());
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(spots, 3),
    );
    if (colour)
      geometry.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(colours, 3),
      );
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, keep(material));
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  // What is still to be run lies on the paper as a line.
  band(
    (i) => {
      const { x, y } = placed[i];
      const side = headings[i];
      return [
        new THREE.Vector3(x - side.y * 0.22, 0.03, y + side.x * 0.22),
        new THREE.Vector3(x + side.y * 0.22, 0.03, y - side.x * 0.22),
      ];
    },
    new THREE.MeshBasicMaterial({ color: '#b6c3c8', side: THREE.DoubleSide }),
  );
  const wall = band(
    (i) => {
      const { x, y } = placed[i];
      return [new THREE.Vector3(x, 0, y), new THREE.Vector3(x, tall[i], y)];
    },
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      roughness: 0.85,
    }),
    (i) => new THREE.Color(colourOf(tint, tint.values[i])),
  );
  wall.castShadow = true;

  let me: Runner;
  let other: Runner | null = null;
  const giveBack = () => {
    for (const thing of made) thing.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  try {
    [me, other] = await Promise.all([
      loadRunner(look),
      past ? loadRunner({ shirt: '#b4bfc7', past: true }) : null,
    ]);
  } catch (error) {
    giveBack();
    throw error;
  }
  for (const runner of [me, other])
    if (runner) {
      runner.root.scale.multiplyScalar(GIANT);
      scene.add(runner.root);
    }

  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 900);
  const at = (share: number) => {
    const spot = Math.min(Math.max(share, 0), 1) * SPOTS;
    const i = Math.min(Math.floor(spot), SPOTS - 1);
    return {
      spot: placed[i].clone().lerp(placed[i + 1], spot - i),
      heading: headings[i]
        .clone()
        .lerp(headings[i + 1], spot - i)
        .normalize(),
    };
  };
  /** The way ahead as the camera takes it: over a long stretch, so a corner is a swing and not a jerk. */
  const course = (share: number) => {
    const sum = new THREE.Vector2();
    for (let j = -10; j <= 10; j++) sum.add(at(share + j * 0.007).heading);
    return sum.lengthSq() > 0.01 ? sum.normalize() : at(share).heading;
  };

  let wanted = 0;
  let now = 0;
  let strides = 0;
  const eye = new THREE.Vector3();
  const gaze = new THREE.Vector3();
  const place = (runner: Runner, share: number, side: number, step: number) => {
    const { spot, heading } = at(share);
    runner.root.position.set(
      spot.x - heading.y * side,
      0,
      spot.y + heading.x * side,
    );
    runner.root.rotation.y = Math.atan2(heading.x, heading.y);
    runner.pose(step);
  };
  const draw = () => {
    const share = Math.min(Math.max((now - DIVE) / (RISE - DIVE), 0), 1);
    const faces = Math.round(share * SPOTS) * 6;
    wall.geometry.setDrawRange(0, faces);
    place(me, share, 3.5, strides);
    if (other) {
      const behind = past!(share);
      other.root.visible = behind !== null && share > 0;
      if (behind !== null) place(other, behind, 1.4, strides + 0.5);
    }
    // Low beside the runner, swinging from one side to the other; high over the whole at both ends.
    const { spot } = at(share);
    const ahead = course(share);
    const swing =
      Math.atan2(ahead.y, ahead.x) + Math.sin(share * 7) * 0.5 + 2.35;
    eye.set(
      spot.x + Math.cos(swing) * 17,
      6.4 + Math.sin(share * 9) * 1.6,
      spot.y + Math.sin(swing) * 17,
    );
    gaze.set(spot.x + ahead.x * 4, 3.4, spot.y + ahead.y * 4);
    const high = Math.max(
      1 - ease(now / DIVE),
      ease((now - RISE) / (1 - RISE)),
    );
    if (high > 0) {
      const away = Math.max(extent * 1.2, 46) / Math.min(camera.aspect, 1.5);
      const turn = now < 0.5 ? -0.6 : -0.6 + (now - RISE) * 2.4;
      eye.lerp(
        new THREE.Vector3(
          middle.x + Math.sin(turn) * away * 0.9,
          away * 0.95,
          middle.y + Math.cos(turn) * away * 0.9,
        ),
        high,
      );
      gaze.lerp(new THREE.Vector3(middle.x, 0, middle.y), high);
    }
    haze.near = 60 + high * extent * 2;
    haze.far = 260 + high * extent * 5;
    camera.position.copy(eye);
    camera.lookAt(gaze);
    renderer.render(scene, camera);
    onAt(share, high > 0.5);
  };
  const resize = () => {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // The words stand on the left: what is looked at stands right of the middle.
    camera.setViewOffset(width, height, -width * 0.13, 0, width, height);
    draw();
  };
  resize();
  const size = new ResizeObserver(resize);
  size.observe(canvas);

  let frame = 0;
  let last = 0;
  const tick = (time: number) => {
    const seconds = Math.min(Math.max(time - last, 0) / 1000, 0.05);
    last = time;
    strides += seconds * STRIDES_PER_SECOND;
    now += (wanted - now) * (1 - Math.exp(-seconds * 7));
    draw();
    frame = requestAnimationFrame(tick);
  };
  return {
    to(share) {
      wanted = share;
      if (frame) return;
      now = share;
      draw();
    },
    run(on) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!on) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    close() {
      cancelAnimationFrame(frame);
      size.disconnect();
      me.dispose();
      other?.dispose();
      giveBack();
    },
  };
}

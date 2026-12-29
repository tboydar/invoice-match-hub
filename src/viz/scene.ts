import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { type FlowItem, STOPS, type Stop, TONES, type Tone } from '../core/stats';
import { hideTip, showTip } from '../ui/tip';

// 3D 的發票流動圖。這個檔案連同 three.js 只有在 stage.ts 決定要用 3D 時才下載。
//
// 看圖的方法：前面一條是主線，由左到右是還沒讀取、等登打、結案。過了「讀取」和「比對」兩道關卡，
// 沒有問題的繼續直走，有問題的轉進後面的格子等人。每張紙是一張發票，所以疊得高就是卡得多。
//
// 沒有東西在動的時候不重畫，不會一直耗電。離開這一頁時，形狀、材質、貼圖、陰影和監聽都會釋放；
// 畫布和 WebGL 連線只有一份，下次回來再用（反覆建立會超過瀏覽器的上限）。

const BELT = 1.7;
const BACK = -3.3;
/** 每一格的位置：左右、前後。 */
const AT: Record<Stop, [x: number, z: number]> = {
  new: [-10, BELT],
  fix: [-5.2, BACK],
  ready: [-2.6, BELT],
  ap: [2.2, BACK],
  buyer: [4.8, BACK],
  wh: [7.4, BACK],
  lead: [10, BACK],
  done: [10, BELT],
};
const GATES: { name: string; x: number }[] = [
  { name: '讀取', x: -7.5 },
  { name: '比對', x: -0.2 },
];
const SHEET = { w: 1.7, h: 0.2, d: 2.2 };
const STEP = 0.24;
/** 在主線上移動時離地面多高。 */
const LOW = 0.36;
const YAW = -0.16;
const PITCH = 0.64;

const TONE_VAR: Record<Tone, string> = { auto: '--c-auto', human: '--c-human', wait: '--c-wait', idle: '--c-idle' };

interface Sheet {
  id: string;
  stop: Stop;
  tone: Tone;
  mesh: Mesh;
  home: Vector3;
  top: MeshLambertMaterial;
}

interface Tween {
  /** 鏡頭的動畫和發票的分開：資料變了只重排發票。 */
  camera?: boolean;
  start: number;
  length: number;
  at(t: number): void;
}

export interface SceneOptions {
  /** 不要動畫，直接跳到結果。 */
  still: boolean;
  describe(id: string): string;
  /** 按了一張發票。沒有權限打開就是 null。 */
  open: ((id: string) => void) | null;
  /** 顯示卡把連線收回去了。 */
  lost(): void;
}

export interface FlowScene {
  set(items: FlowItem[]): void;
  destroy(): void;
}

let renderer: WebGLRenderer | null = null;
/** 上次離開時每張發票在哪裡。回來的時候從那裡開始動，看得出這段期間誰走了、走去哪。 */
let seen = new Map<string, { stop: Stop; tone: Tone }>();
let introduced = false;

const ease = (t: number): number => 0.5 - Math.cos(Math.PI * t) / 2;
const byStop = <T>(make: (stop: Stop, name: string) => T): Record<Stop, T> =>
  Object.fromEntries(STOPS.map(({ id, name }) => [id, make(id, name)])) as Record<Stop, T>;
const clamp = (n: number, low: number, high: number): number => Math.max(low, Math.min(high, n));

/** 一張紙的正面：編號、幾行明細和合計。只畫編號，不寫金額，因為不是每個角色都能看金額。 */
function paperFace(id: string, ink: Color, line: Color): CanvasTexture {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [272, 352];
  const g = canvas.getContext('2d');
  if (g) {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 272, 352);
    g.fillStyle = `#${ink.getHexString()}`;
    g.font = '600 104px "Encode Sans Semi Condensed", sans-serif';
    g.textBaseline = 'top';
    g.fillText(id.slice(-3), 24, 22);
    g.fillStyle = `#${line.getHexString()}`;
    for (const [y, w] of [
      [150, 224],
      [184, 224],
      [218, 180],
      [252, 204],
    ])
      g.fillRect(24, y, w, 10);
    g.fillRect(152, 300, 96, 24);
  }
  const face = new CanvasTexture(canvas);
  face.colorSpace = SRGBColorSpace;
  face.anisotropy = 4;
  return face;
}

export function createScene(host: HTMLElement, canvas: HTMLCanvasElement, context: WebGL2RenderingContext, options: SceneOptions): FlowScene {
  renderer ??= new WebGLRenderer({ canvas, context });
  const gpu = renderer;
  gpu.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  gpu.setClearColor(0xffffff, 0);
  gpu.shadowMap.enabled = true;

  const bin: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    bin.push(thing);
    return thing;
  };
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => new Color(css.getPropertyValue(name).trim());

  // ── 場景：地面的影子、主線、側線、格子、兩道關卡
  const scene = new Scene();
  const camera = new PerspectiveCamera(13, 3, 1, 400);
  const sun = keep(new DirectionalLight(0xffffff, 2));
  sun.position.set(-7, 15, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 1024);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 8, bottom: -7, near: 2, far: 40 });
  scene.add(sun, keep(new HemisphereLight(0xffffff, color('--line'), 1.75)));

  const cube = keep(new BoxGeometry(1, 1, 1));
  const plate = keep(new RoundedBoxGeometry(2.25, 0.1, 2.8, 2, 0.05));
  const paint = (name: string) => keep(new MeshLambertMaterial({ color: color(name) }));
  const [mainPaint, sidePaint, padPaint, gatePaint] = [paint('--primary-tint'), paint('--line-2'), paint('--panel'), paint('--primary')];
  const block = (material: MeshLambertMaterial, size: [number, number, number], at: [number, number, number], cast = false) => {
    const mesh = new Mesh(cube, material);
    mesh.scale.set(...size);
    mesh.position.set(...at);
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    scene.add(mesh);
  };
  const ground = new Mesh(keep(new PlaneGeometry(60, 30)), keep(new ShadowMaterial({ opacity: 0.16, color: color('--bar') })));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.12;
  ground.receiveShadow = true;
  scene.add(ground);
  block(mainPaint, [23, 0.12, 3.2], [0, -0.06, BELT]);
  for (const { id } of STOPS) {
    const [x, z] = AT[id];
    if (z === BACK) block(sidePaint, [1.5, 0.1, 2.1], [x, -0.07, -0.93]);
    const mesh = new Mesh(plate, padPaint);
    mesh.position.set(x, z === BACK ? -0.05 : 0, z);
    mesh.receiveShadow = true;
    mesh.castShadow = z === BACK;
    scene.add(mesh);
  }
  for (const { x } of GATES) {
    for (const side of [-1, 1]) block(gatePaint, [0.56, 1.5, 0.1], [x, 0.75, BELT + side * 1.44], true);
    block(gatePaint, [0.56, 0.12, 2.98], [x, 1.5, BELT], true);
  }
  // 主線上的方向箭頭
  const marks: number[] = [];
  for (let x = -8.4; x < 8.6; x += 0.8) {
    if (Math.abs(x - AT.ready[0]) < 1.4 || GATES.some((g) => Math.abs(x + 0.13 - g.x) < 0.45)) continue;
    marks.push(x, 0.008, BELT + 0.2, x + 0.26, 0.008, BELT, x, 0.008, BELT - 0.2);
  }
  const arrows = keep(new BufferGeometry());
  arrows.setAttribute('position', new BufferAttribute(new Float32Array(marks), 3));
  scene.add(new Mesh(arrows, keep(new MeshBasicMaterial({ color: color('--c-human') }))));

  // ── 發票
  const paper = keep(new RoundedBoxGeometry(SHEET.w, SHEET.h, SHEET.d, 2, 0.04));
  const edge = Object.fromEntries(TONES.map(({ id }) => [id, paint(TONE_VAR[id])])) as Record<Tone, MeshLambertMaterial>;
  const [ink, line] = [color('--ink'), color('--line')];
  const sheets = new Map<string, Sheet>();
  const piles = byStop((): Sheet[] => []);
  const heightOf = (count: number): number => (count ? 0.05 + SHEET.h / 2 + (count - 1) * STEP : 0);
  const dress = (sheet: Sheet, tone: Tone) => {
    const side = edge[tone];
    sheet.mesh.material = [side, side, sheet.top, side, side, side];
  };

  function add(item: FlowItem): void {
    const top = keep(new MeshLambertMaterial({ map: keep(paperFace(item.id, ink, line)) }));
    const mesh = new Mesh(paper, top);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const sheet: Sheet = { ...item, mesh, home: new Vector3(), top };
    dress(sheet, item.tone);
    mesh.userData.id = item.id;
    sheets.set(item.id, sheet);
    piles[item.stop].push(sheet);
    scene.add(mesh);
  }

  // ── 格子上方的名字和張數、關卡的名字：用 HTML 疊在畫布上，字才會清楚
  const layer = document.createElement('div');
  layer.className = 'scene-names';
  layer.setAttribute('aria-hidden', 'true');
  const names: { el: HTMLElement; point: Vector3 }[] = [];
  const nameTag = (className: string, point: Vector3, ...inside: (Node | string)[]) => {
    const el = document.createElement('div');
    el.className = className;
    el.append(...inside);
    layer.append(el);
    names.push({ el, point });
    return el;
  };
  const tags = byStop((id, name) => {
    const count = document.createElement('b');
    count.className = 'num';
    // 放在紙的後緣上方，不會蓋住最上面那張的編號
    const point = new Vector3(AT[id][0], 0, AT[id][1] - SHEET.d / 2 - 0.1);
    const el = nameTag('pad-name', point, count, name);
    el.dataset.stop = id;
    return { count, el, point };
  });
  for (const { name, x } of GATES) nameTag('gate-name', new Vector3(x, 1.62, BELT), name);
  host.replaceChildren(canvas, layer);

  // ── 鏡頭：不管畫面多寬，都剛好把整個場景放進去
  let [yaw, pitch] = [YAW, PITCH];
  let [width, height] = [0, 0];
  const look = new Vector3(0, 0.6, 0);
  const CORNERS = [
    ...[-11.6, 11.6].flatMap((x) => [new Vector3(x, 0, BELT + 1.7), new Vector3(x, 0, BACK - 1.5)]),
    new Vector3(AT.new[0] - 0.8, heightOf(13), BELT - 1.1),
    ...[AT.fix[0], AT.lead[0]].map((x) => new Vector3(x, heightOf(8), BACK - 1.1)),
  ];
  const probe = new Vector3();
  const reach = () => {
    const span = { left: 9, right: -9, low: 9, high: -9 };
    for (const corner of CORNERS) {
      probe.copy(corner).project(camera);
      span.left = Math.min(span.left, probe.x);
      span.right = Math.max(span.right, probe.x);
      span.low = Math.min(span.low, probe.y);
      span.high = Math.max(span.high, probe.y);
    }
    return span;
  };
  function frame(): void {
    if (!width) return;
    camera.clearViewOffset();
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const [roomX, roomY] = [2 - 40 / width, 2 - 84 / height]; // 上方留給名字
    let [near, far] = [20, 320];
    for (let i = 0; i < 16; i++) {
      const away = (near + far) / 2;
      camera.position
        .set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
        .multiplyScalar(away)
        .add(look);
      camera.lookAt(look);
      camera.updateMatrixWorld();
      const s = reach();
      if (s.right - s.left > roomX || s.high - s.low > roomY) near = away;
      else far = away;
    }
    const s = reach();
    const [midX, lowY] = [(s.left + s.right) / 2, s.low + 1 - 32 / height];
    camera.setViewOffset(width, height, (midX * width) / 2, (-lowY * height) / 2, width, height);
  }

  function draw(): void {
    if (!width) return;
    gpu.render(scene, camera);
    for (const { el, point } of names) {
      probe.copy(point).project(camera);
      el.style.transform = `translate(-50%, -100%) translate(${(((probe.x + 1) / 2) * width).toFixed(1)}px, ${(((1 - probe.y) / 2) * height).toFixed(1)}px)`;
    }
  }

  // ── 動畫：有東西在動才跑
  let tweens: Tween[] = [];
  let timer = 0;
  let frames = 0;
  let began = 0;
  function tick(now: number): void {
    timer = 0;
    // 沒有顯示卡的電腦畫得很慢：動畫直接跳到結果，不要卡住整頁
    if (!frames) began = now;
    const slow = ++frames === 9 && now - began > 8 * 90;
    tweens = tweens.filter((w) => {
      const t = slow ? 1 : clamp((now - w.start) / w.length, 0, 1);
      if (now >= w.start || slow) w.at(t);
      return t < 1;
    });
    draw();
    if (tweens.length) timer = requestAnimationFrame(tick);
  }
  function wake(): void {
    if (timer) return;
    frames = 0;
    timer = requestAnimationFrame(tick);
  }
  function play(tween: Omit<Tween, 'start'>, delay = 0): void {
    tweens.push({ ...tween, start: performance.now() + delay });
    wake();
  }

  /** 一張發票從現在的位置走到新的格子：先下到主線，穿過關卡，再直走或轉進側線。 */
  function route(from: Vector3, was: Stop, to: Vector3, stop: Stop): CatmullRomCurve3 {
    const p = (x: number, y: number, z: number) => new Vector3(x, y, z);
    const points = [from.clone()];
    const [backFrom, backTo] = [AT[was][1] === BACK, AT[stop][1] === BACK];
    if (to.x - from.x < 4 || (backFrom && backTo)) points.push(p((from.x + to.x) / 2, Math.max(from.y, to.y) + 1.6, (from.z + to.z) / 2));
    else {
      if (backFrom) points.push(p(from.x + 0.2, from.y + 0.4, from.z + 1.2), p(from.x + 0.8, LOW, BELT - 0.6));
      else points.push(p(from.x + 0.5, from.y + 0.15, BELT), p(from.x + 1.9, LOW + 0.15, BELT));
      if (backTo) points.push(p(to.x - 1.3, LOW, BELT), p(to.x - 0.1, LOW + 0.3, BELT - 1.6), p(to.x, to.y + 0.7, BACK + 1));
      else points.push(p(to.x - 2.2, LOW, BELT), p(to.x - 0.5, to.y + 0.6, BELT));
    }
    points.push(to.clone());
    const curve = new CatmullRomCurve3(points, false, 'centripetal');
    curve.arcLengthDivisions = 80;
    return curve;
  }

  function settle(sheet: Sheet, index: number): void {
    const [x, z] = AT[sheet.stop];
    sheet.home.set(x, heightOf(index + 1), z);
  }

  function setTag(stop: Stop): void {
    const count = piles[stop].length;
    tags[stop].count.textContent = String(count);
    tags[stop].el.classList.toggle('is-empty', !count);
  }

  function set(items: FlowItem[], animate = !options.still): void {
    pull(null);
    hideTip();
    tweens = tweens.filter((w) => w.camera);
    // 從最上面那張開始走，紙才不會互相穿過
    const moving: { sheet: Sheet; was: Stop }[] = [];
    for (const { id: stop } of STOPS)
      for (const sheet of [...piles[stop]].reverse()) {
        const item = items.find((i) => i.id === sheet.id);
        if (!item) continue;
        if (item.stop !== stop) {
          moving.push({ sheet, was: stop });
          piles[stop].splice(piles[stop].indexOf(sheet), 1);
          sheet.stop = item.stop;
        } else dress(sheet, item.tone);
        sheet.tone = item.tone;
      }
    for (const { sheet } of moving) piles[sheet.stop].push(sheet);
    for (const { id } of STOPS) {
      piles[id].forEach(settle);
      setTag(id);
    }
    const lift = (stop: Stop) => heightOf(piles[stop].length) + 0.2;

    if (!animate) {
      for (const sheet of sheets.values()) {
        sheet.mesh.position.copy(sheet.home);
        sheet.mesh.rotation.set(0, 0, 0);
        dress(sheet, sheet.tone);
      }
      for (const { id } of STOPS) tags[id].point.y = lift(id);
      if (!tweens.length) draw();
      return;
    }
    const span = moving.length * 150 + 700;
    for (const { id } of STOPS) {
      const { point } = tags[id];
      const [from, to] = [point.y, lift(id)];
      if (from !== to) play({ length: span, at: (t) => (point.y = from + (to - from) * t) });
    }
    for (const sheet of sheets.values()) {
      if (moving.some((m) => m.sheet === sheet) || sheet.mesh.position.equals(sheet.home)) continue;
      const from = sheet.mesh.position.clone();
      sheet.mesh.rotation.set(0, 0, 0);
      play({ length: 320, at: (t) => sheet.mesh.position.lerpVectors(from, sheet.home, ease(t)) }, 200);
    }
    moving.forEach(({ sheet, was }, i) => {
      const curve = route(sheet.mesh.position, was, sheet.home, sheet.stop);
      const { mesh, tone } = sheet;
      const way = new Vector3();
      play(
        {
          length: 700 + curve.getLength() * 42,
          at(t) {
            curve.getPointAt(ease(t), mesh.position);
            curve.getTangentAt(ease(t), way);
            mesh.rotation.z = t < 1 ? way.x * way.y * 0.45 : 0;
            if (t > 0.5) dress(sheet, tone);
          },
        },
        i * 150,
      );
    });
  }

  // ── 操作：指到一張就抽出來一點並顯示說明，按下去打開，拖曳換角度
  const off = new AbortController();
  const listen = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) =>
    canvas.addEventListener(type, fn as EventListener, { signal: off.signal });
  const ray = new Raycaster();
  const mouse = new Vector2();
  let picked: Sheet | null = null;
  let drag: { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null = null;

  function pull(sheet: Sheet | null): void {
    if (picked === sheet) return;
    if (picked) picked.mesh.position.copy(picked.home);
    picked = sheet;
    if (sheet) sheet.mesh.position.z = sheet.home.z + 0.5;
    canvas.style.cursor = sheet && options.open ? 'pointer' : '';
    if (!tweens.length) draw();
  }
  function find(e: PointerEvent | MouseEvent): Sheet | null {
    if (tweens.length) return null;
    const r = canvas.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    ray.setFromCamera(mouse, camera);
    // 用原來的位置判斷，不然抽出來的那張會讓游標底下的紙一直換
    if (picked) picked.mesh.position.copy(picked.home);
    const all = [...sheets.values()].map((s) => s.mesh);
    for (const mesh of all) mesh.updateMatrixWorld();
    const hit = ray.intersectObjects(all, false)[0];
    if (picked) picked.mesh.position.z = picked.home.z + 0.5;
    return hit ? (sheets.get(hit.object.userData.id) ?? null) : null;
  }
  listen('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, yaw, pitch, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  listen('pointermove', (e) => {
    if (!drag) {
      const sheet = find(e);
      pull(sheet);
      if (sheet) showTip(options.describe(sheet.id), e.clientX, e.clientY - 6);
      else hideTip();
      return;
    }
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) {
      drag.moved = true;
      pull(null);
      hideTip();
      canvas.classList.add('is-drag');
    }
    yaw = clamp(drag.yaw - dx * 0.004, YAW - 0.55, YAW + 0.75);
    pitch = clamp(drag.pitch + dy * 0.003, 0.34, 1.05);
    frame();
    wake();
  });
  const letGo = () => {
    const moved = drag?.moved;
    drag = null;
    canvas.classList.remove('is-drag');
    if (!moved) return;
    const [y0, p0] = [yaw, pitch];
    const back = (t: number) => {
      if (drag) return;
      yaw = y0 + (YAW - y0) * ease(t);
      pitch = p0 + (PITCH - p0) * ease(t);
      frame();
    };
    if (options.still) {
      back(1);
      draw();
    } else play({ camera: true, length: 600, at: back }, 500);
  };
  listen('pointerup', (e) => {
    const click = drag && !drag.moved;
    letGo();
    const sheet = click ? find(e) : null;
    if (!sheet) return;
    hideTip();
    if (options.open) options.open(sheet.id);
    else showTip(options.describe(sheet.id), e.clientX, e.clientY - 6);
  });
  listen('pointercancel', letGo);
  listen('pointerleave', () => {
    if (drag) return;
    pull(null);
    hideTip();
  });
  canvas.addEventListener('webglcontextlost', () => options.lost(), { signal: off.signal });

  const sizer = new ResizeObserver(() => {
    const box = host.getBoundingClientRect();
    if (!box.width || !box.height || (box.width === width && box.height === height)) return;
    [width, height] = [box.width, box.height];
    gpu.setSize(width, height, false);
    frame();
    draw();
  });
  sizer.observe(host);

  let ready = false;
  return {
    set(items) {
      if (!ready) {
        ready = true;
        // 編號小的放上面：先收到的先走
        for (const item of [...items].reverse()) add({ ...item, ...(options.still ? null : seen.get(item.id)) });
        const start = [...sheets.values()].map(({ id, stop, tone }) => ({ id, stop, tone }));
        set(start, false);
        if (!introduced && !options.still) {
          yaw = YAW - 0.35;
          const turn = (t: number) => {
            if (drag) return;
            yaw = YAW - 0.35 * (1 - ease(t));
            frame();
          };
          play({ camera: true, length: 1100, at: turn }, 150);
        }
        introduced = true;
      }
      set(items);
    },
    destroy() {
      seen = new Map([...sheets.values()].map(({ id, stop, tone }) => [id, { stop, tone }]));
      off.abort();
      sizer.disconnect();
      cancelAnimationFrame(timer);
      tweens = [];
      hideTip();
      scene.clear();
      for (const thing of bin) thing.dispose();
      gpu.renderLists.dispose();
      gpu.setSize(1, 1, false);
      host.replaceChildren();
    },
  };
}

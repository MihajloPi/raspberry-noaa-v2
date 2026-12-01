/*
 * 3D Earth banner for the passes page.
 *
 * Photoreal globe (day/night from the real sun position, city lights, ocean glint, atmosphere,
 * stars), the ground station, the next scheduled pass, and the station's satellites propagated
 * live in the browser with SGP4 from the station's own TLE file (/tle), each with its visibility
 * footprint and a trail that is thick and solid behind the satellite, then dashed and fading.
 *
 * Scene coordinates are Earth-fixed, 1 unit = Earth radius: +X = 0 deg lon, +Y = north pole,
 * +Z = 90 deg W (this matches how THREE.SphereGeometry lays out an equirectangular texture).
 * The Earth never moves; the camera orbits it (drag, or slow auto-rotation).
 *
 * Libraries (served locally, see assets/earth/VERSIONS.txt): three.js 0.160.1, satellite.js 5.0.0.
 */
import * as THREE from '../earth/three.module.min.js';
import { OrbitControls } from '../earth/OrbitControls.js';
import * as sat from '../earth/satellite.es.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI, RE = 6371;

const TRAIL_MINUTES = 30;        // how far back the trail goes
const TRAIL_STEP_S = 15;         // trail sample spacing
const TRAIL_SOLID = 0.25;        // first quarter of the trail is solid, the rest dashed
const SAT_COLORS = { 'METEOR-M2 3': '#ffb547', 'METEOR-M2 4': '#4fd8ff' };
const SPARE_COLORS = ['#ff6fa8', '#9cff6f', '#c58bff', '#ffe066'];

/* ---------- small helpers ---------- */

const norm180 = d => { d = (d + 180) % 360; if (d < 0) d += 360; return d - 180; };

// geographic position -> scene vector
function latLonToVec(latDeg, lonDeg, r = 1) {
  const la = latDeg * D2R, lo = lonDeg * D2R;
  return new THREE.Vector3(r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo));
}

// satellite.js Earth-fixed km (x: 0 lon, y: 90E, z: north) -> scene units
const ecfToScene = (ecf, out) => out.set(ecf.x / RE, ecf.z / RE, -ecf.y / RE);

// sub-solar point (same low-precision solar formula as the satellite view, orbital-command.html)
function sunSubpoint(ms) {
  const d = (ms - 946728000000) / 86400000;                 // days since J2000
  const L = (280.460 + 0.9856474 * d) % 360;
  const g = (357.528 + 0.9856003 * d) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 0.0000004 * d) * D2R;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const gmst = sat.gstime(new Date(ms));
  return { lat: dec * R2D, lon: norm180((ra - gmst) * R2D) };
}

// "NAME\n1 ...\n2 ..." blocks -> [{name, satrec}]
function parseTLE(text) {
  const lines = String(text).split(/\r?\n/).map(s => s.trimEnd()).filter(s => s.trim());
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('1 ') && lines[i + 1] && lines[i + 1].startsWith('2 ')) {
      const prev = i > 0 && !lines[i - 1].startsWith('2 ') ? lines[i - 1].trim() : '';
      try {
        out.push({ name: prev || 'NORAD ' + lines[i].slice(2, 7).trim(), satrec: sat.twoline2satrec(lines[i], lines[i + 1]) });
      } catch (e) { /* skip a broken element set */ }
      i++;
    }
  }
  return out;
}

// soft round glow texture for sprites
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function fmtDuration(s) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, '0')} min`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

/* ---------- next pass card (works without WebGL too) ---------- */

function startNextPassCard(hero, colorFor, overheadInfo) {
  const box = hero.querySelector('.earth-nextpass');
  if (!box) return;
  let passes = [];
  try { passes = JSON.parse(hero.dataset.nextPasses || '[]'); } catch (e) { passes = []; }
  passes = passes.map(p => ({ ...p, start: +p.start, end: +p.end, elev: +p.elev })).sort((a, b) => a.start - b.start);

  const tz = hero.dataset.timezone;
  let timeFmt;
  try { timeFmt = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', timeZone: tz || undefined }); }
  catch (e) { timeFmt = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' }); }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function render() {
    const now = Date.now() / 1000;
    const over = overheadInfo();
    const p = passes.find(x => x.end > now);
    let html = '';
    if (over) {
      html = `<div class="np-head">Overhead now</div>
        <div class="np-sat" style="color:${colorFor(over.name)}">${esc(over.name)}</div>
        <div class="np-count">elevation ${over.el.toFixed(0)}° · azimuth ${over.az.toFixed(0)}°</div>`;
    } else if (p && p.start <= now) {
      html = `<div class="np-head">Pass in progress</div>
        <div class="np-sat" style="color:${colorFor(p.sat)}">${esc(p.sat)}</div>
        <div class="np-count">max ${p.elev.toFixed(0)}° · ends in ${fmtDuration(p.end - now)}</div>`;
    } else if (p) {
      html = `<div class="np-head">Next pass</div>
        <div class="np-sat" style="color:${colorFor(p.sat)}">${esc(p.sat)}</div>
        <div class="np-count">${timeFmt.format(new Date(p.start * 1000))} · max ${p.elev.toFixed(0)}°${p.dir ? ' · ' + esc(p.dir) : ''}
          · in ${fmtDuration(p.start - now)}</div>`;
    } else {
      html = '<div class="np-head">Next pass</div><div>No more passes scheduled</div>';
    }
    if (box.innerHTML !== html) box.innerHTML = html;
  }
  render();
  setInterval(render, 1000);
}

/* ---------- main ---------- */

function main() {
  const hero = document.getElementById('earth-hero');
  if (!hero) return;

  const lat = parseFloat(hero.dataset.lat) || 0;
  const lon = parseFloat(hero.dataset.lon) || 0;
  const stationLabel = hero.dataset.stationLabel || 'Ground station';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // satellite colours, shared by the 3D scene, the labels and the next pass card
  const colorMap = new Map();
  const colorFor = name => {
    const key = String(name).trim().toUpperCase();
    if (!colorMap.has(key)) {
      colorMap.set(key, SAT_COLORS[key] || SPARE_COLORS[colorMap.size % SPARE_COLORS.length]);
    }
    return colorMap.get(key);
  };
  let overhead = null;   // {name, el, az} while a satellite's footprint covers the station
  startNextPassCard(hero, colorFor, () => overhead);

  const canvas = hero.querySelector('canvas');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  } catch (e) {
    return;   // no WebGL: the static fallback picture stays
  }
  // textures and colours are used exactly as authored (no colour-space conversion)
  THREE.ColorManagement.enabled = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 200);
  const sunDir = new THREE.Vector3(1, 0, 0);

  /* textures */
  const manager = new THREE.LoadingManager();
  const loader = new THREE.TextureLoader(manager);
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tex = name => {
    const t = loader.load('/assets/earth/' + name);
    t.anisotropy = maxAniso;
    return t;
  };
  let texturesReady = false;
  manager.onLoad = () => { texturesReady = true; };

  /* Earth */
  const earthMat = new THREE.ShaderMaterial({
    uniforms: {
      dayMap: { value: tex('earth_day.jpg') },
      nightMap: { value: tex('earth_night.jpg') },
      specMap: { value: tex('earth_specular.jpg') },
      sunDir: { value: sunDir },
    },
    vertexShader: `
      varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform sampler2D dayMap, nightMap, specMap; uniform vec3 sunDir;
      varying vec2 vUv; varying vec3 vN; varying vec3 vW;
      void main() {
        vec3 n = normalize(vN);
        vec3 V = normalize(cameraPosition - vW);
        float d = dot(n, sunDir);
        float dayMix = smoothstep(-0.10, 0.16, d);            // soft day/night line
        vec3 day = texture2D(dayMap, vUv).rgb;
        vec3 night = texture2D(nightMap, vUv).rgb;
        float lum = max(night.r, max(night.g, night.b));
        vec3 lights = night * smoothstep(0.20, 0.65, lum) * vec3(1.35, 1.1, 0.75) * 1.7;
        vec3 nightCol = day * 0.035 + lights;
        vec3 dayCol = day * (0.22 + 1.0 * clamp(d, 0.0, 1.0));
        vec3 col = mix(nightCol, dayCol, dayMix);
        vec3 H = normalize(sunDir + V);                          // sun glint on water
        float spec = pow(max(dot(n, H), 0.0), 45.0) * texture2D(specMap, vUv).r * dayMix;
        col += vec3(0.6, 0.75, 1.0) * spec * 0.55;
        float rim = 1.0 - max(dot(n, V), 0.0);                   // atmosphere haze at the limb
        col += vec3(0.25, 0.5, 1.0) * pow(rim, 3.0) * (0.15 + 0.85 * dayMix) * 0.9;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), earthMat));

  /* atmosphere glow around the limb */
  const atmoMat = new THREE.ShaderMaterial({
    uniforms: { sunDir: { value: sunDir } },
    // drawn on the inside of a slightly larger shell: the far wall seen just outside the Earth's
    // limb. Brightest right at the limb, fading outwards; tinted by whether that limb is in daylight
    vertexShader: `
      varying vec3 vNw; varying vec3 vW;
      void main() {
        vNw = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 sunDir; varying vec3 vNw; varying vec3 vW;
      void main() {
        vec3 viewDir = normalize(vW - cameraPosition);
        float facing = dot(vNw, viewDir);                 // 0 at the shell's outer edge, ~0.39 at the limb
        float i = pow(clamp(facing / 0.39, 0.0, 1.0), 1.8);
        vec3 limbN = normalize(vNw - viewDir * facing);   // direction of the Earth's limb below
        float lit = 0.2 + 0.8 * smoothstep(-0.35, 0.45, dot(limbN, sunDir));
        gl_FragColor = vec4(vec3(0.32, 0.62, 1.0) * i * lit * 1.3, 1.0);
      }`,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.085, 96, 48), atmoMat));

  /* stars */
  const addStars = (count, size, alpha) => {
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.randomDirection().multiplyScalar(70 + Math.random() * 40);
      pos.set([v.x, v.y, v.z], i * 3);
      const t = Math.random();
      col.set([0.8 + 0.2 * t, 0.85 + 0.1 * t, 1.0], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({
      size, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: alpha, depthWrite: false,
    })));
  };
  addStars(2200, 1.3, 0.7);
  addStars(300, 2.4, 0.9);

  /* labels (HTML, placed over the canvas every frame) */
  const labelLayer = hero.querySelector('.earth-labels');
  const makeLabel = (text, color) => {
    const el = document.createElement('div');
    el.className = 'earth-label hidden';
    el.textContent = text;
    el.style.color = color;
    labelLayer.appendChild(el);
    return el;
  };
  const tmpV = new THREE.Vector3();
  // is the straight line from the camera to p blocked by the Earth?
  const behindEarth = p => {
    const cam = camera.position;
    const dir = tmpV.copy(p).sub(cam);
    const len = dir.length();
    dir.divideScalar(len);
    const b = cam.dot(dir), c = cam.lengthSq() - 1;
    const disc = b * b - c;
    if (disc < 0) return false;
    const t = -b - Math.sqrt(disc);
    return t > 0 && t < len - 1e-3;
  };
  const placeLabel = (el, p) => {
    const hidden = behindEarth(p);
    el.classList.toggle('hidden', hidden);
    if (hidden) return;
    const s = tmpV.copy(p).project(camera);
    const x = (s.x * 0.5 + 0.5) * hero.clientWidth, y = (-s.y * 0.5 + 0.5) * hero.clientHeight;
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -150%)`;
  };

  /* ground station */
  const glow = glowTexture();
  const stationPos = latLonToVec(lat, lon, 1.002);
  const stationUnit = stationPos.clone().normalize();
  const stationDot = new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  stationDot.position.copy(stationPos);
  const stationGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glow, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  stationGlow.position.copy(stationPos);
  // the station marker takes the colour of a satellite whose footprint covers it
  const setStationColor = c => { stationDot.material.color.set(c); stationGlow.material.color.set(c); };
  scene.add(stationDot, stationGlow);
  const stationLabelEl = makeLabel(stationLabel, '#ffffff');
  const stationObserver = { latitude: lat * D2R, longitude: lon * D2R, height: 0.1 };

  /* satellites */
  const trailVertex = `
    uniform float radius; varying float vU;
    void main() {
      vU = uv.x;
      // the tube is built around the path; shrink it after the solid part
      vec3 centre = position - normal * radius;
      float w = mix(1.0, 0.45, smoothstep(${(TRAIL_SOLID - 0.04).toFixed(2)}, ${(TRAIL_SOLID + 0.04).toFixed(2)}, vU));
      gl_Position = projectionMatrix * modelViewMatrix * vec4(centre + normal * radius * w, 1.0);
    }`;
  const trailFragment = `
    uniform vec3 color; varying float vU;
    void main() {
      if (vU > ${TRAIL_SOLID.toFixed(2)} && fract(vU * 40.0) > 0.55) discard;   // dashes
      float a = pow(1.0 - vU, 1.4);                                            // fade out
      gl_FragColor = vec4(color, a * 0.95);
    }`;
  const TUBE_R = 0.0055;
  const satellites = [];

  function addSatellite(entry) {
    const color = new THREE.Color(colorFor(entry.name));
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.013, 16, 8), new THREE.MeshBasicMaterial({ color }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    halo.scale.setScalar(0.09);
    const fpMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.13, depthWrite: false, side: THREE.DoubleSide });
    const ringMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.65 });
    const footprint = new THREE.Group();
    const trailMat = new THREE.ShaderMaterial({
      uniforms: { color: { value: color }, radius: { value: TUBE_R } },
      vertexShader: trailVertex, fragmentShader: trailFragment,
      transparent: true, depthWrite: false,
    });
    const trail = new THREE.Mesh(new THREE.BufferGeometry(), trailMat);
    scene.add(dot, halo, footprint, trail);
    satellites.push({
      ...entry, color, dot, halo, footprint, fpMat, ringMat, fpLam: -1, trail,
      pos: new THREE.Vector3(), alt: 0, ok: false, label: makeLabel(entry.name, colorFor(entry.name)),
    });
  }

  // footprint = cap of angular radius lam around +Y, rotated onto the sub-satellite point
  function rebuildFootprint(s, lam) {
    s.footprint.children.forEach(c => c.geometry.dispose());
    s.footprint.clear();
    const cap = new THREE.SphereGeometry(1.003, 72, 12, 0, Math.PI * 2, 0, lam);
    const ringPts = [];
    for (let i = 0; i <= 128; i++) {
      const ph = (i / 128) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.sin(lam) * Math.cos(ph), Math.cos(lam), Math.sin(lam) * Math.sin(ph)).multiplyScalar(1.004));
    }
    s.footprint.add(new THREE.Mesh(cap, s.fpMat), new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), s.ringMat));
    s.fpLam = lam;
  }

  const ecfAt = (satrec, date) => {
    const pv = sat.propagate(satrec, date);
    if (!pv || !pv.position) return null;
    return sat.eciToEcf(pv.position, sat.gstime(date));
  };

  const yAxis = new THREE.Vector3(0, 1, 0), subVec = new THREE.Vector3();
  function updateSatellites(ms, rebuildTrail) {
    overhead = null;
    let stationTint = 0xffffff;
    for (const s of satellites) {
      const ecf = ecfAt(s.satrec, new Date(ms));
      s.ok = !!ecf;
      s.dot.visible = s.halo.visible = s.footprint.visible = s.trail.visible = s.ok;
      if (!s.ok) { s.label.classList.add('hidden'); continue; }
      ecfToScene(ecf, s.pos);
      s.dot.position.copy(s.pos);
      s.halo.position.copy(s.pos);
      const r = s.pos.length();
      s.alt = (r - 1) * RE;

      const lam = Math.acos(Math.min(1, 1 / r));
      if (Math.abs(lam - s.fpLam) > 0.2 * D2R) rebuildFootprint(s, lam);
      subVec.copy(s.pos).normalize();
      s.footprint.quaternion.setFromUnitVectors(yAxis, subVec);

      if (subVec.angleTo(stationUnit) < lam) {
        const look = sat.ecfToLookAngles(stationObserver, ecf);
        overhead = { name: s.name, el: look.elevation * R2D, az: look.azimuth * R2D };
        stationTint = s.color;
      }

      if (rebuildTrail) {
        const pts = [s.pos.clone()];
        const n = Math.round((TRAIL_MINUTES * 60) / TRAIL_STEP_S);
        const first = Math.floor(ms / 1000 / TRAIL_STEP_S) * TRAIL_STEP_S * 1000;
        for (let k = 0; k <= n; k++) {
          const e = ecfAt(s.satrec, new Date(first - k * TRAIL_STEP_S * 1000));
          if (e) pts.push(ecfToScene(e, new THREE.Vector3()));
        }
        if (pts.length > 2) {
          const curve = new THREE.CatmullRomCurve3(pts);
          s.trail.geometry.dispose();
          s.trail.geometry = new THREE.TubeGeometry(curve, pts.length * 2, TUBE_R, 6, false);
        }
      }
    }
    setStationColor(stationTint);
  }

  /* camera + controls */
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.5;
  controls.minPolarAngle = 0.3;
  controls.maxPolarAngle = Math.PI - 0.3;
  controls.autoRotate = !reduceMotion;
  controls.autoRotateSpeed = 0.35;          // positive = Earth seems to turn eastwards, like the real one
  let resumeTimer = null;
  controls.addEventListener('start', () => { controls.autoRotate = false; clearTimeout(resumeTimer); });
  controls.addEventListener('end', () => {
    clearTimeout(resumeTimer);
    if (!reduceMotion) resumeTimer = setTimeout(() => { controls.autoRotate = true; }, 4000);
  });

  let viewDistance = 4;
  camera.position.copy(latLonToVec(lat - 12, lon, viewDistance));   // start over the station
  function resize() {
    const w = hero.clientWidth, h = hero.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Earth about 78 % of the banner height, or of the width on narrow (portrait) screens
    const half = Math.tan((camera.fov * D2R) / 2);
    viewDistance = Math.max(1.28, 1.32 / camera.aspect) / half;
    camera.position.setLength(viewDistance);
    camera.setViewOffset(w, h, 0, -h * 0.07, w, h);   // globe slightly below centre, under the title
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(hero);
  resize();

  /* sun */
  const updateSun = () => {
    const s = sunSubpoint(Date.now());
    sunDir.copy(latLonToVec(s.lat, s.lon, 1));
  };
  updateSun();
  setInterval(updateSun, 30000);

  /* satellites from the station's TLE file */
  const note = hero.querySelector('.earth-note');
  fetch(hero.dataset.tleUrl || '/tle')
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
    .then(text => {
      const list = parseTLE(text);
      if (!list.length) throw new Error('no element sets');
      list.forEach(addSatellite);
      updateSatellites(Date.now(), true);
    })
    .catch(() => { if (note) note.textContent = 'Satellite data unavailable'; });

  /* render loop - paused while the banner is off screen or the tab is hidden */
  let onScreen = true, running = false, lastTrail = 0, shownReady = false;
  function frame(t) {
    if (!onScreen || document.hidden) { running = false; return; }
    const ms = Date.now();
    const rebuild = ms - lastTrail > 1000;
    if (rebuild) lastTrail = ms;
    if (satellites.length) updateSatellites(ms, rebuild);

    const pulse = 0.055 + 0.02 * Math.sin(t / 380);
    stationGlow.scale.setScalar(pulse);

    controls.update();
    renderer.render(scene, camera);
    placeLabel(stationLabelEl, stationPos);
    for (const s of satellites) if (s.ok) placeLabel(s.label, s.pos);
    if (texturesReady && !shownReady) { hero.classList.add('webgl-ready'); shownReady = true; }
    requestAnimationFrame(frame);
  }
  const start = () => { if (!running && onScreen && !document.hidden) { running = true; requestAnimationFrame(frame); } };
  new IntersectionObserver(entries => { onScreen = entries[0].isIntersecting; start(); }).observe(hero);
  document.addEventListener('visibilitychange', start);
  start();
}

main();

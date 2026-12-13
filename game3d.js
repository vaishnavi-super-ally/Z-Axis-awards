import * as THREE from "three";

(() => {
  "use strict";

  const canvas = document.querySelector("#game");
  const frame = document.querySelector(".game-frame");
  const intro = document.querySelector("#intro-card");
  const endCard = document.querySelector("#end-card");
  const pauseCard = document.querySelector("#pause-card");
  const crosshair = document.querySelector("#crosshair");
  const hitmarker = document.querySelector("#hitmarker");
  const toast = document.querySelector("#toast");
  const held = new Set();
  const clock = new THREE.Clock();
  const clockSeconds = 180;
  const arena = 19.5;
  const clamp = THREE.MathUtils.clamp;

  const state = {
    mode: "title", elapsed: 0, kills: 0, streak: 0, health: 100, armor: 50,
    yaw: 0, pitch: 0, verticalSpeed: 0, grounded: true, lastDamage: 0,
    nextShot: 0, reload: 0, reloadDuration: 0, hurtFlash: 0, hitFlash: 0,
    toastTime: 0, mouseDown: false, soundOn: true, audio: null,
    weaponIndex: 0, bots: [], projectiles: [], particles: [], tracers: [], dragAim: false,
    network: { enabled: false, playerId: null, matchId: null, players: new Map(), poll: 0, update: 0, statusTimer: 0, deaths: 0 },
    menuTarget: new THREE.Vector3(0, 1.1, 0), weaponBob: 0
  };
  const weapons = [
    { name: "VECTOR-9 / AUTO", magSize: 30, ammo: 30, reserve: 90, fireRate: 0.098, damage: 24, reload: 1.35, spread: 0.012, pellets: 1, color: 0xffce73 },
    { name: "RANGER-12 / PUMP", magSize: 6, ammo: 6, reserve: 30, fireRate: 0.72, damage: 12, reload: 1.72, spread: 0.052, pellets: 7, color: 0xff9d64 }
  ];

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.setSize(frame.clientWidth, frame.clientHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x101a28);
  scene.fog = new THREE.Fog(0x101a28, 24, 58);
  const camera = new THREE.PerspectiveCamera(78, frame.clientWidth / frame.clientHeight, 0.08, 100);
  camera.rotation.order = "YXZ";
  scene.add(camera);

  const hemisphere = new THREE.HemisphereLight(0xc3ddec, 0x283444, 1.25);
  scene.add(hemisphere);
  const keyLight = new THREE.DirectionalLight(0xffdfbd, 1.7);
  keyLight.position.set(-11, 18, 8);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1536, 1536);
  keyLight.shadow.camera.left = -26;
  keyLight.shadow.camera.right = 26;
  keyLight.shadow.camera.top = 26;
  keyLight.shadow.camera.bottom = -26;
  keyLight.shadow.normalBias = 0.045;
  keyLight.shadow.bias = -0.0002;
  scene.add(keyLight);

  const matCache = new Map();
  function mat(color, options = {}) {
    const key = `${color}:${options.metalness || 0}:${options.roughness ?? .76}:${options.emissive || 0}:${options.emissiveIntensity || 0}`;
    if (!matCache.has(key)) {
      matCache.set(key, new THREE.MeshStandardMaterial({
        color, metalness: options.metalness || 0, roughness: options.roughness ?? .76,
        flatShading: true, emissive: options.emissive || 0,
        emissiveIntensity: options.emissiveIntensity || 0
      }));
    }
    return matCache.get(key);
  }
  const geo = {
    box: new THREE.BoxGeometry(1, 1, 1),
    sphere: new THREE.SphereGeometry(1, 12, 8),
    ico: new THREE.IcosahedronGeometry(1, 1),
    cylinder: new THREE.CylinderGeometry(1, 1, 1, 10),
    cone: new THREE.ConeGeometry(1, 1, 6),
    ring: new THREE.TorusGeometry(1, .035, 8, 24)
  };
  function mesh(parent, geometry, color, position, scale, options = {}) {
    const result = new THREE.Mesh(geometry, mat(color, options));
    result.position.set(...position);
    result.scale.set(...scale);
    if (options.rotation) result.rotation.set(...options.rotation);
    result.castShadow = options.castShadow !== false;
    result.receiveShadow = options.receiveShadow !== false;
    if (options.name) result.name = options.name;
    parent.add(result);
    return result;
  }

  const obstacles = [];
  function makeConcreteTexture(baseColor, repeat) {
    const textureCanvas = document.createElement("canvas");
    textureCanvas.width = 384;
    textureCanvas.height = 384;
    const context = textureCanvas.getContext("2d");
    context.fillStyle = baseColor;
    context.fillRect(0, 0, 384, 384);
    for (let i = 0; i < 14500; i++) {
      const shade = Math.random() > .5 ? "235,237,226" : "17,23,29";
      const alpha = .025 + Math.random() * .11;
      context.fillStyle = `rgba(${shade},${alpha})`;
      const size = Math.random() * 2.2 + .4;
      context.fillRect(Math.random() * 384, Math.random() * 384, size, size);
    }
    for (let i = 0; i < 44; i++) {
      context.strokeStyle = `rgba(9,15,20,${.05 + Math.random() * .08})`;
      context.lineWidth = .4 + Math.random() * .8;
      const x = Math.random() * 384, y = Math.random() * 384;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + Math.random() * 35, y + Math.random() * 35);
      context.stroke();
    }
    const texture = new THREE.CanvasTexture(textureCanvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeat, repeat);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return texture;
  }
  function addSolid(x, y, z, width, height, depth, color, options = {}) {
    const block = mesh(scene, geo.box, color, [x, y, z], [width, height, depth], options);
    if (options.blocking !== false) obstacles.push({ x, z, hx: width / 2, hz: depth / 2, mesh: block });
    return block;
  }
  function createArena() {
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(72, 32, 16),
      new THREE.MeshBasicMaterial({ color: 0x10213a, side: THREE.BackSide, fog: false })
    );
    scene.add(sky);
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 20, 12),
      new THREE.MeshBasicMaterial({ color: 0x6486a9, fog: false })
    );
    moon.position.set(-32, 18, -43);
    scene.add(moon);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(48, 48), new THREE.MeshStandardMaterial({
      map: makeConcreteTexture("#202931", 13), roughness: .94, metalness: .06
    }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.12;
    floor.receiveShadow = true;
    scene.add(floor);
    const floorInset = new THREE.Mesh(new THREE.PlaneGeometry(38, 38), new THREE.MeshStandardMaterial({
      map: makeConcreteTexture("#29343b", 12), roughness: .91, metalness: .08
    }));
    floorInset.rotation.x = -Math.PI / 2;
    floorInset.position.y = -0.1;
    floorInset.receiveShadow = true;
    scene.add(floorInset);

    const gridPoints = [];
    for (let i = -18; i <= 18; i += 2) {
      gridPoints.push(i, -0.085, -18, i, -0.085, 18, -18, -0.085, i, 18, -0.085, i);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute("position", new THREE.Float32BufferAttribute(gridPoints, 3));
    scene.add(new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: 0x99a69a, transparent: true, opacity: .14 })));

    const wall = new THREE.MeshStandardMaterial({
      map: makeConcreteTexture("#26333b", 3), metalness: .24, roughness: .7
    });
    const edge = mat(0x60727a, { metalness: .36, roughness: .55 });
    addSolid(0, 2.5, -20, 42, 5, 1, wall);
    addSolid(0, 2.5, 20, 42, 5, 1, wall);
    addSolid(-20, 2.5, 0, 1, 5, 40, wall);
    addSolid(20, 2.5, 0, 1, 5, 40, wall);
    for (let i = -16; i <= 16; i += 4) {
      addSolid(i, 1.15, -19.35, 2.9, 1.55, .16, i % 8 ? 0x263640 : 0x31434c, { metalness: .28, roughness: .6 });
      addSolid(i, 3.75, -19.35, 2.9, .12, .16, i % 8 ? 0x4b6675 : 0x7f2f38, { emissive: i % 8 ? 0x152b36 : 0x3b1115, emissiveIntensity: .4 });
    }
    for (const [x, z] of [[-17, -15], [17, -15], [-17, 15], [17, 15]]) {
      addSolid(x, 3.1, z, .32, 6.2, .32, 0x1e2a32, { metalness: .5 });
      addSolid(x, 5.32, z, 1.15, .16, 1.15, 0x668198, { metalness: .75, roughness: .3 });
    }
    for (let i = -14; i <= 14; i += 7) {
      addSolid(i, 4.95, 19.3, 4.8, .12, .12, i < 0 ? 0xcf424f : 0x3c82b8, {
        emissive: i < 0 ? 0x7d1b24 : 0x1a4d78, emissiveIntensity: .8, blocking: false
      });
    }
    for (let i = -16; i <= 16; i += 4) {
      addSolid(i, 4.55, -19.42, .16, .12, .08, edge, { blocking: false });
      addSolid(i, 4.55, 19.42, .16, .12, .08, edge, { blocking: false });
    }
    const platform = new THREE.Mesh(new THREE.CircleGeometry(4.5, 6), mat(0x2d3539));
    platform.rotation.x = -Math.PI / 2;
    platform.position.y = -.08;
    scene.add(platform);

    const coverSpecs = [
      [-9, -8, 2.4, 2.1, 1.35], [0, -8.7, 3.8, 1.8, 1.2], [9, -8, 2.4, 2.1, 1.35],
      [-9, 8, 2.4, 2.1, 1.35], [0, 8.7, 3.8, 1.8, 1.2], [9, 8, 2.4, 2.1, 1.35],
      [-12.2, 0, 1.35, 2.6, 1.35], [12.2, 0, 1.35, 2.6, 1.35],
      [-5, -3.4, 2.5, 1.55, 1.2], [5, 3.4, 2.5, 1.55, 1.2],
      [5, -3.4, 2.5, 1.55, 1.2], [-5, 3.4, 2.5, 1.55, 1.2]
    ];
    const colors = [0x526266, 0x5d6868, 0x465b63, 0x606766];
    coverSpecs.forEach(([x, z, h, width, depth], i) => {
      const box = addSolid(x, h / 2, z, width, h, depth, colors[i % colors.length], { metalness: .18 });
      const trim = mesh(scene, geo.box, i % 2 ? 0x87a5a4 : 0xe59a65,
        [x, h + .045, z], [width + .08, .08, depth + .08],
        { emissive: i % 2 ? 0x18302e : 0x42241b, emissiveIntensity: .35, blocking: false });
      void box; void trim;
    });

    for (let i = 0; i < 6; i++) {
      const z = -14 + i * 5.6;
      const pillarX = i % 2 ? -17 : 17;
      addSolid(pillarX, 2, z, 1.5, 4, 1.5, 0x414e50, { metalness: .2 });
      addSolid(pillarX, 3.8, z, 1.68, .18, 1.68, 0x718078, { metalness: .42 });
    }
    for (const [x, z, color] of [
      [-18.8, -18.8, 0xff694e], [18.8, -18.8, 0x54d9db],
      [-18.8, 18.8, 0xf3b24e], [18.8, 18.8, 0x9875ff]
    ]) {
      addSolid(x, 2.1, z, .36, 4.1, .36, 0x424f52, { blocking: false });
      addSolid(x, 3.92, z, .55, .09, .55, color, {
        blocking: false, emissive: color, emissiveIntensity: 1.2, roughness: .25
      });
      const light = new THREE.PointLight(color, 2, 11);
      light.position.set(x, 3.6, z);
      scene.add(light);
    }
    for (const [x, z, rot] of [[-18, 0, 0], [18, 0, 0], [0, -18, Math.PI / 2], [0, 18, Math.PI / 2]]) {
      const sign = mesh(scene, geo.box, 0x253339, [x * .92, 3.2, z * .92], [3.8, .83, .12], { rotation: [0, rot, 0], blocking: false });
      const signGlow = mesh(sign, geo.box, 0xf16a4e, [0, 0, .54], [1.4, .035, .02], {
        emissive: 0xb53922, emissiveIntensity: 1.5, blocking: false
      });
      signGlow.castShadow = false;
    }
  }
  createArena();

  const player = { position: new THREE.Vector3(0, 1.68, 15.4), speed: new THREE.Vector3(), radius: .38 };
  function collidesAt(x, z, radius = player.radius) {
    if (Math.abs(x) > 18.65 || Math.abs(z) > 18.65) return true;
    return obstacles.some(o => Math.abs(x - o.x) < o.hx + radius && Math.abs(z - o.z) < o.hz + radius);
  }

  const weaponRoot = new THREE.Group();
  camera.add(weaponRoot);
  function buildWeapon(index) {
    while (weaponRoot.children.length) weaponRoot.remove(weaponRoot.children[0]);
    const shotgun = index === 1;
    const bodyColor = shotgun ? 0x5b594d : 0x4c575c;
    mesh(weaponRoot, geo.box, bodyColor, [.31, -.33, -.66], [.25, .26, .66], { metalness: .63, roughness: .42 });
    mesh(weaponRoot, geo.box, shotgun ? 0x302d28 : 0x22292c, [.31, -.29, -.99], [.105, .105, shotgun ? .78 : .58], { metalness: .72, roughness: .29 });
    mesh(weaponRoot, geo.box, shotgun ? 0x71624e : 0x758588, [.31, -.18, -.62], [.21, .075, .38], { metalness: .75, roughness: .33 });
    mesh(weaponRoot, geo.box, 0x2f3431, [.3, -.52, -.44], [.19, .28, .2], { rotation: [-.2, 0, -.12] });
    mesh(weaponRoot, geo.box, 0x263236, [.31, -.21, -.47], [.16, .11, .13]);
    mesh(weaponRoot, geo.box, 0x9c7450, [.31, -.48, -.12], [.2, .12, .24]);
    mesh(weaponRoot, geo.box, 0xe88359, [.31, -.185, -.68], [.075, .035, .19], {
      emissive: 0x71351c, emissiveIntensity: .42
    });
    mesh(weaponRoot, geo.cylinder, 0x171d20, [.31, -.29, shotgun ? -1.52 : -1.32], [.085, .075, .38], {
      rotation: [Math.PI / 2, 0, 0], metalness: .82, roughness: .22
    });
    mesh(weaponRoot, geo.box, 0x11171a, [.31, -.11, -.64], [.18, .09, .26], {
      metalness: .78, roughness: .18
    });
    mesh(weaponRoot, geo.box, 0x2d9bd1, [.31, -.06, -.64], [.12, .025, .14], {
      emissive: 0x14546e, emissiveIntensity: .8, blocking: false
    });
    const flash = new THREE.Mesh(new THREE.ConeGeometry(.15, .55, 8), mat(0xffd898, {
      emissive: 0xff9b43, emissiveIntensity: 2
    }));
    flash.rotation.x = -Math.PI / 2;
    flash.position.set(.31, -.32, shotgun ? -1.7 : -1.42);
    flash.visible = false;
    weaponRoot.add(flash);
    const point = new THREE.PointLight(0xffa957, 0, 5);
    point.position.copy(flash.position);
    weaponRoot.add(point);
    state.muzzleFlash = flash;
    state.muzzleLight = point;
    state.weaponRecoil = 0;
  }
  buildWeapon(0);

  const botMeshList = [];
  const botNames = ["DRONE-04", "DRONE-08", "DRONE-11", "DRONE-16"];
  const botPaint = [0xff765f, 0x62d4d1, 0xf5bd5b, 0xa890fa];
  const spawnPositions = [
    [-13.4, -13.1], [13.1, -12.6], [-13, 12.6], [13.2, 12.7]
  ];
  function addBotMesh(parent, geometry, color, pos, scale, extra = {}) {
    const item = mesh(parent, geometry, color, pos, scale, extra);
    item.userData.bot = parent.userData.bot;
    botMeshList.push(item);
    return item;
  }
  function createBot(index) {
    const paint = botPaint[index];
    const root = new THREE.Group();
    root.userData.bot = index;
    scene.add(root);
    const body = new THREE.Group();
    body.userData.bot = index;
    root.add(body);
    const dark = 0x343b40;
    addBotMesh(body, geo.box, dark, [0, .91, 0], [.72, .79, .46], { metalness: .22 });
    addBotMesh(body, geo.box, paint, [0, 1.18, -.01], [.79, .43, .5], { metalness: .28 });
    addBotMesh(body, geo.box, 0x283137, [0, .63, .04], [.54, .32, .44]);
    addBotMesh(body, geo.box, 0x7d8b8b, [0, 1.76, .01], [.5, .43, .43], { metalness: .38 });
    addBotMesh(body, geo.box, 0x151e24, [0, 1.76, .236], [.34, .12, .04], {
      emissive: paint, emissiveIntensity: .72
    });
    addBotMesh(body, geo.box, 0xc3c6b7, [0, 2.02, 0], [.42, .075, .38], { rotation: [0, 0, .08] });
    for (const side of [-1, 1]) {
      addBotMesh(body, geo.box, dark, [side * .49, 1.03, .04], [.24, .69, .28], { rotation: [0, 0, side * -.12] });
      addBotMesh(body, geo.box, 0x30373b, [side * .22, .29, .02], [.27, .61, .31]);
      addBotMesh(body, geo.box, 0x1e2529, [side * .22, .07, .14], [.33, .14, .46]);
    }
    addBotMesh(body, geo.box, 0x22292c, [0, 1.04, .47], [.22, .18, .72], { metalness: .55 });
    addBotMesh(body, geo.box, 0x84918c, [0, 1.08, .87], [.15, .11, .12], { metalness: .68 });
    const light = new THREE.PointLight(paint, .7, 5);
    light.position.set(0, 1.75, .4);
    root.add(light);
    const [sx, sz] = spawnPositions[index];
    root.position.set(sx, 0, sz);
    const bot = {
      root, body, light, index, name: botNames[index], paint,
      spawn: new THREE.Vector3(sx, 0, sz), health: 100, kills: 0,
      respawn: 0, phase: index * 1.6, fire: 2.1 + index * .37,
      strafe: index % 2 ? 1 : -1, flash: 0
    };
    state.bots.push(bot);
    body.traverse(child => { if (child.isMesh) child.userData.bot = index; });
  }
  for (let i = 0; i < 4; i++) createBot(i);

  const raycaster = new THREE.Raycaster();
  const center = new THREE.Vector2(0, 0);
  const sceneryMeshes = obstacles.map(o => o.mesh);
  const botMaterials = [];
  botMeshList.forEach(item => botMaterials.push(item.material));
  function updateCamera() {
    camera.position.copy(player.position);
    camera.rotation.set(state.pitch, state.yaw, 0, "YXZ");
  }
  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    state.toastTime = 1.65;
  }
  function setWeapon(index) {
    state.weaponIndex = index;
    buildWeapon(index);
    updateHud();
    if (state.mode === "playing") showToast(index === 0 ? "VECTOR-9 · FULL AUTO" : "RANGER-12 · 7-PELLET BURST");
  }
  function updateHud() {
    const weapon = weapons[state.weaponIndex];
    document.querySelector("#health-value").textContent = Math.ceil(state.health);
    document.querySelector("#health-bar").style.width = `${clamp(state.health, 0, 100)}%`;
    document.querySelector("#armor-value").textContent = Math.ceil(state.armor);
    document.querySelector("#armor-bar").style.width = `${clamp(state.armor / 50 * 100, 0, 100)}%`;
    document.querySelector("#frag-count").textContent = String(state.kills).padStart(2, "0");
    document.querySelector("#streak-count").textContent = String(state.streak).padStart(2, "0");
    document.querySelector("#ammo-count").textContent = state.reload > 0 ? "…" : String(weapon.ammo).padStart(2, "0");
    document.querySelector("#reserve-count").textContent = weapon.reserve;
    document.querySelector("#weapon-label").textContent = weapon.name;
    const remain = Math.max(0, clockSeconds - state.elapsed);
    document.querySelector("#match-clock").textContent = `${String(Math.floor(remain / 60)).padStart(2, "0")}:${String(Math.floor(remain % 60)).padStart(2, "0")}`;
  }
  function removeNetworkPlayers() {
    state.network.players.forEach(playerMesh => scene.remove(playerMesh.root));
    state.network.players.clear();
  }
  function createNetworkPlayer(playerData) {
    const root = new THREE.Group();
    root.position.set(playerData.x, playerData.y - 1.68, playerData.z);
    root.rotation.y = playerData.yaw || 0;
    const body = new THREE.Group();
    root.add(body);
    mesh(body, geo.box, 0x346fa2, [0, 0.95, 0], [.68, .82, .44], { metalness: .18 });
    mesh(body, geo.box, 0x71aee8, [0, 1.56, 0], [.58, .48, .46], { emissive: 0x173f69, emissiveIntensity: .28 });
    mesh(body, geo.box, 0x161f2b, [0, 1.61, .25], [.39, .1, .05], { emissive: 0x2e83cf, emissiveIntensity: .7 });
    mesh(body, geo.cylinder, 0x28333b, [-.26, .28, .02], [.16, .55, .16]);
    mesh(body, geo.cylinder, 0x28333b, [.26, .28, .02], [.16, .55, .16]);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: (() => {
        const labelCanvas = document.createElement("canvas");
        labelCanvas.width = 256;
        labelCanvas.height = 64;
        const context = labelCanvas.getContext("2d");
        context.fillStyle = "rgba(7,16,31,.82)";
        context.fillRect(0, 0, 256, 64);
        context.fillStyle = "#78b9ff";
        context.font = "600 24px monospace";
        context.textAlign = "center";
        context.fillText(playerData.name || "PLAYER", 128, 42);
        return new THREE.CanvasTexture(labelCanvas);
      })(),
      transparent: true
    }));
    label.position.set(0, 2.35, 0);
    label.scale.set(2.2, .55, 1);
    root.add(label);
    root.traverse(child => {
      if (child.isMesh) child.userData.networkId = playerData.id;
    });
    scene.add(root);
    return {
      root, body, label, name: playerData.name || "PLAYER",
      kills: playerData.kills || 0, deaths: playerData.deaths || 0,
      target: root.position.clone(), targetRotation: playerData.yaw || 0
    };
  }
  async function postJson(path, body) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error(`Server returned ${response.status}`);
    return response.json();
  }
  async function refreshServerStatus() {
    const indicator = document.querySelector("#network-indicator");
    const stats = document.querySelectorAll(".menu-stats > div");
    const start = performance.now();
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      if (!response.ok) throw new Error(`Status request failed: ${response.status}`);
      const status = await response.json();
      const ping = Math.round(performance.now() - start);
      stats[0].querySelector("strong").textContent = String(status.onlinePlayers);
      stats[0].querySelector("em").textContent = "real guests online";
      stats[1].querySelector("strong").textContent = String(status.activeMatches);
      stats[1].querySelector("em").textContent = `${status.availableServers} local server${status.availableServers === 1 ? "" : "s"}`;
      stats[2].querySelector("strong").textContent = `${ping}`;
      stats[2].querySelector("em").textContent = `${String(status.region).toUpperCase()} · round trip ms`;
      const region = String(status.region).toUpperCase();
      const serverName = region === "LOCAL" ? "LOCAL SERVER" : `${region} SERVER`;
      indicator.innerHTML = `<span class="server-dot"></span> ${serverName} <span class="meta-divider">/</span> ${ping} MS`;
      document.querySelector("#connection-label").textContent = `${status.onlinePlayers} ONLINE · LOCAL SERVER`;
    } catch (error) {
      stats[0].querySelector("strong").textContent = "—";
      stats[0].querySelector("em").textContent = "server unreachable";
      stats[1].querySelector("strong").textContent = "—";
      stats[1].querySelector("em").textContent = "not connected";
      stats[2].querySelector("strong").textContent = "—";
      stats[2].querySelector("em").textContent = "no ping available";
      indicator.innerHTML = '<span class="offline-indicator"></span> LOCAL SERVER OFFLINE';
      document.querySelector("#connection-label").textContent = "NO MATCH SERVER";
    }
  }
  function leaveNetworkMatch() {
    if (!state.network.playerId) return;
    const playerId = state.network.playerId;
    state.network.enabled = false;
    state.network.playerId = null;
    state.network.matchId = null;
    removeNetworkPlayers();
    postJson("/api/match/leave", { playerId }).catch(() => {});
  }
  async function startNetworkMatch() {
    try {
      const joined = await postJson("/api/match/join", { name: "GUEST-" + Math.floor(1000 + Math.random() * 9000) });
      if (state.network.playerId) {
        await postJson("/api/match/leave", { playerId: state.network.playerId });
        removeNetworkPlayers();
      }
      state.network.enabled = true;
      state.network.playerId = joined.playerId;
      state.network.matchId = joined.matchId;
      state.network.poll = 0;
      state.network.update = 0;
      state.network.deaths = 0;
      player.position.set(joined.spawn.x, joined.spawn.y, joined.spawn.z);
      player.speed.set(0, 0, 0);
      state.mode = "playing";
      state.elapsed = 0;
      state.kills = 0;
      state.streak = 0;
      state.health = 100;
      state.armor = 50;
      state.lastHitAt = 0;
      state.reload = 0;
      state.nextShot = 0;
      state.yaw = joined.spawn.yaw;
      state.pitch = 0;
      state.lastDamage = 0;
      weapons[0].ammo = weapons[0].magSize;
      weapons[1].ammo = weapons[1].magSize;
      state.bots.forEach(bot => { bot.root.visible = false; });
      intro.hidden = true;
      endCard.hidden = true;
      pauseCard.hidden = true;
      showToast(`LOCAL MATCH · ${joined.playerId.slice(0, 8)} · LIVE`);
      updateHud();
      refreshServerStatus();
      updateCamera();
      if (canvas.requestPointerLock) canvas.requestPointerLock();
    } catch (error) {
      showToast("LOCAL SERVER UNAVAILABLE");
      console.error(error);
    }
  }
  async function pollNetwork(dt) {
    if (!state.network.enabled || !state.network.playerId) return;
    state.network.update += dt;
    state.network.poll += dt;
    if (state.network.update >= .1) {
      state.network.update = 0;
      postJson("/api/match/update", {
        playerId: state.network.playerId,
        x: player.position.x, y: player.position.y, z: player.position.z,
        yaw: state.yaw, pitch: state.pitch
      }).catch(() => {});
    }
    if (state.network.poll >= .5) {
      state.network.poll = 0;
      fetch(`/api/match/state?player=${encodeURIComponent(state.network.playerId)}`)
        .then(response => response.ok ? response.json() : null)
        .then(snapshot => {
          if (!snapshot) return;
          const seen = new Set();
          snapshot.players.forEach(playerData => {
            if (playerData.id === state.network.playerId) {
              state.health = playerData.health;
              state.kills = playerData.kills;
              if (playerData.deaths > state.network.deaths) {
                state.network.deaths = playerData.deaths;
                player.position.set(playerData.x, playerData.y, playerData.z);
                player.speed.set(0, 0, 0);
                state.hurtFlash = .18;
                showToast("ELIMINATED · RESPAWN");
              }
              updateHud();
              return;
            }
            remote.name = playerData.name || remote.name;
            remote.kills = playerData.kills || 0;
            seen.add(playerData.id);
            let remote = state.network.players.get(playerData.id);
            if (!remote) {
              remote = createNetworkPlayer(playerData);
              state.network.players.set(playerData.id, remote);
            }
            remote.target.set(playerData.x, playerData.y - 1.68, playerData.z);
            remote.targetRotation = playerData.yaw || 0;
          });
          state.network.players.forEach((remote, id) => {
            if (!seen.has(id)) {
              scene.remove(remote.root);
              state.network.players.delete(id);
            }
          });
        }).catch(() => {});
    }
  }
  function sound(freq, duration, type = "sine", volume = .035) {
    if (!state.soundOn) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      state.audio = state.audio || new Audio();
      if (state.audio.state === "suspended") state.audio.resume();
      const osc = state.audio.createOscillator(), gain = state.audio.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, state.audio.currentTime);
      osc.frequency.exponentialRampToValueAtTime(Math.max(45, freq * .38), state.audio.currentTime + duration);
      gain.gain.setValueAtTime(volume, state.audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, state.audio.currentTime + duration);
      osc.connect(gain); gain.connect(state.audio.destination);
      osc.start(); osc.stop(state.audio.currentTime + duration);
    } catch (error) {
      console.warn("Audio could not start:", error);
    }
  }
  function emit(position, color, count = 8, speed = 3.4) {
    for (let i = 0; i < count; i++) {
      const direction = new THREE.Vector3(Math.random() - .5, Math.random() * .95, Math.random() - .5).normalize();
      const particle = new THREE.Mesh(geo.ico, mat(color, { emissive: color, emissiveIntensity: 1.15, roughness: .38 }));
      particle.position.copy(position);
      particle.scale.setScalar(.045 + Math.random() * .065);
      scene.add(particle);
      state.particles.push({ mesh: particle, velocity: direction.multiplyScalar(speed * (.45 + Math.random())), life: .38 + Math.random() * .42 });
    }
  }
  function makeTracer(start, end, color) {
    const lineGeometry = new THREE.BufferGeometry().setFromPoints([start.clone(), end.clone()]);
    const line = new THREE.Line(lineGeometry, new THREE.LineBasicMaterial({
      color, transparent: true, opacity: .9, depthWrite: false
    }));
    scene.add(line);
    state.tracers.push({ line, life: .075 });
  }
  function popHitmarker() {
    state.hitFlash = .14;
    hitmarker.classList.add("show");
    crosshair.classList.add("hit");
  }
  function hitBot(bot, damage, point) {
    if (bot.respawn > 0) return;
    bot.health -= damage;
    bot.flash = .1;
    emit(point, bot.paint, 5, 2);
    popHitmarker();
    sound(540, .09, "triangle", .025);
    if (bot.health <= 0) {
      bot.health = 0;
      bot.respawn = 3.1;
      bot.kills += 1;
      state.kills += 1;
      state.streak += 1;
      showToast(`${bot.name} · TARGET DOWN`);
      emit(bot.root.position.clone().add(new THREE.Vector3(0, 1, 0)), bot.paint, 20, 4.1);
      sound(180, .24, "sawtooth", .04);
    }
    updateHud();
  }
  function fire() {
    if (state.mode !== "playing" || state.reload > 0 || state.nextShot > 0) return;
    const weapon = weapons[state.weaponIndex];
    if (weapon.ammo <= 0) {
      sound(180, .065, "square", .012);
      if (weapon.reserve > 0) reload();
      return;
    }
    weapon.ammo--;
    state.nextShot = weapon.fireRate;
    state.weaponRecoil = state.weaponIndex === 0 ? .045 : .095;
    state.muzzleFlash.visible = true;
    state.muzzleFlash.scale.setScalar(.75 + Math.random() * .45);
    state.muzzleLight.intensity = state.weaponIndex === 0 ? 2.8 : 5;
    state.flashTime = .045;
    sound(state.weaponIndex === 0 ? 112 : 78, .075, "sawtooth", state.weaponIndex === 0 ? .028 : .05);

    const direction = new THREE.Vector3();
    camera.getWorldDirection(direction);
    let connected = false;
    for (let pellet = 0; pellet < weapon.pellets; pellet++) {
      const shotDirection = direction.clone().add(new THREE.Vector3(
        (Math.random() - .5) * weapon.spread,
        (Math.random() - .5) * weapon.spread,
        (Math.random() - .5) * weapon.spread
      )).normalize();
      raycaster.set(camera.position, shotDirection);
      raycaster.far = 56;
      const hits = state.network.enabled ? [] : raycaster.intersectObjects(botMeshList, false);
      const hit = hits.find(item => state.bots[item.object.userData.bot]?.respawn <= 0);
      if (hit) {
        const bot = state.bots[hit.object.userData.bot];
        hitBot(bot, weapon.damage, hit.point);
        connected = true;
      }
      if (!hit && state.network.enabled) {
        const networkHits = raycaster.intersectObjects(
          Array.from(state.network.players.values(), remote => remote.root),
          true
        );
        if (networkHits[0]) {
          const targetId = networkHits[0].object.userData.networkId;
          if (targetId) {
            postJson("/api/match/action", {
              playerId: state.network.playerId,
              targetId,
              kind: state.weaponIndex === 0 ? "rifle" : "shotgun",
              yaw: state.yaw,
              pitch: state.pitch
            }).then(result => {
              if (result.hit) {
                popHitmarker();
                emit(networkHits[0].point, 0x71aee8, 5, 2);
              }
            }).catch(() => {});
            connected = true;
          }
        }
      }
    }
    if (!connected) {
      raycaster.set(camera.position, direction);
      raycaster.far = 56;
      const wallHit = raycaster.intersectObjects(sceneryMeshes, false)[0];
      if (wallHit) emit(wallHit.point, weapon.color, 3, 1.3);
    }
    updateHud();
  }
  function reload() {
    const weapon = weapons[state.weaponIndex];
    if (state.reload > 0 || weapon.ammo === weapon.magSize || weapon.reserve <= 0 || state.mode !== "playing") return;
    state.reload = weapon.reload;
    state.reloadDuration = weapon.reload;
    state.mouseDown = false;
    sound(320, .16, "square", .014);
    showToast("RELOADING");
  }
  function damagePlayer(amount, bot, start) {
    if (state.lastDamage > 0 || state.mode !== "playing") return;
    state.lastDamage = .38;
    state.lastHitAt = state.elapsed;
    const absorbed = Math.min(state.armor, amount * .55);
    state.armor -= absorbed;
    state.health = Math.max(0, state.health - (amount - absorbed));
    state.hurtFlash = .16;
    state.streak = 0;
    document.querySelector("#hurt-flash").classList.add("show");
    const end = camera.position.clone();
    makeTracer(start, end, bot.paint);
    emit(end, 0xff6558, 6, 1.8);
    sound(92, .16, "triangle", .03);
    updateHud();
    if (state.health <= 0) {
      state.mode = "dead";
      state.mouseDown = false;
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      showResult(false);
    }
  }
  function botShoot(bot) {
    const origin = bot.root.position.clone().add(new THREE.Vector3(0, 1.36, 0));
    const target = player.position.clone();
    const toTarget = target.clone().sub(origin);
    const distance = toTarget.length();
    if (distance > 25) return;
    const direction = toTarget.normalize();
    raycaster.set(origin, direction);
    raycaster.far = distance;
    const wall = raycaster.intersectObjects(sceneryMeshes, false)[0];
    if (wall && wall.distance < distance - .45) return;
    const spread = distance > 14 ? .12 : .055;
    const end = target.clone().add(new THREE.Vector3(
      (Math.random() - .5) * spread * distance,
      (Math.random() - .5) * spread * distance,
      (Math.random() - .5) * spread * distance
    ));
    makeTracer(origin, end, bot.paint);
    if (Math.random() < Math.max(.08, .3 - distance * .006)) damagePlayer(6 + Math.random() * 3, bot, origin);
  }
  function moveBots(dt) {
    for (const bot of state.bots) {
      if (bot.respawn > 0) {
        bot.respawn -= dt;
        if (bot.respawn <= 0) {
          bot.health = 100;
          bot.root.position.copy(bot.spawn);
          bot.root.visible = true;
          showToast(`${bot.name} · RE-ENTERED RANGE`);
        } else {
          bot.root.visible = Math.floor(bot.respawn * 8) % 2 === 0;
        }
        continue;
      }
      bot.phase += dt;
      bot.fire -= dt;
      bot.flash = Math.max(0, bot.flash - dt);
      const p = bot.root.position;
      const deltaX = player.position.x - p.x;
      const deltaZ = player.position.z - p.z;
      const distance = Math.hypot(deltaX, deltaZ) || 1;
      const directionX = deltaX / distance;
      const directionZ = deltaZ / distance;
      const desiredRange = bot.index % 2 ? 8.3 : 10.1;
      let moveX = 0, moveZ = 0;
      if (distance > desiredRange + 1.4) { moveX += directionX; moveZ += directionZ; }
      else if (distance < desiredRange - 1.7) { moveX -= directionX; moveZ -= directionZ; }
      moveX += -directionZ * bot.strafe * .45;
      moveZ += directionX * bot.strafe * .45;
      const moveLength = Math.hypot(moveX, moveZ) || 1;
      moveX /= moveLength; moveZ /= moveLength;
      const nextX = p.x + moveX * dt * 1.9;
      const nextZ = p.z + moveZ * dt * 1.9;
      if (!collidesAt(nextX, p.z, .34)) p.x = nextX;
      else bot.strafe *= -1;
      if (!collidesAt(p.x, nextZ, .34)) p.z = nextZ;
      else bot.strafe *= -1;
      bot.root.rotation.y = Math.atan2(directionX, directionZ);
      bot.body.position.y = Math.abs(Math.sin(bot.phase * 5)) * .055;
      bot.light.intensity = bot.flash > 0 ? 4 : .7;
      if (bot.fire <= 0) {
        bot.fire = .95 + Math.random() * .72;
        botShoot(bot);
      }
    }
  }
  function updatePlayer(dt) {
    let forward = (held.has("w") || held.has("arrowup") ? 1 : 0) - (held.has("s") || held.has("arrowdown") ? 1 : 0);
    let strafe = (held.has("d") || held.has("arrowright") ? 1 : 0) - (held.has("a") || held.has("arrowleft") ? 1 : 0);
    const moving = Math.hypot(forward, strafe) > 0;
    if (moving) {
      const norm = Math.hypot(forward, strafe);
      forward /= norm; strafe /= norm;
    }
    const sprint = held.has("shift");
    const speed = sprint ? 9.1 : 6.35;
    const sin = Math.sin(state.yaw), cos = Math.cos(state.yaw);
    const vx = (strafe * cos - forward * sin) * speed;
    const vz = (strafe * sin + forward * cos) * speed;
    player.speed.x += (vx - player.speed.x) * Math.min(1, dt * 13);
    player.speed.z += (vz - player.speed.z) * Math.min(1, dt * 13);
    let nextX = player.position.x + player.speed.x * dt;
    let nextZ = player.position.z + player.speed.z * dt;
    if (collidesAt(nextX, player.position.z)) { nextX = player.position.x; player.speed.x = 0; }
    if (collidesAt(nextX, nextZ)) { nextZ = player.position.z; player.speed.z = 0; }
    player.position.x = nextX; player.position.z = nextZ;

    if (held.has(" ") && state.grounded) {
      state.verticalSpeed = 7.4;
      state.grounded = false;
    }
    state.verticalSpeed -= 18 * dt;
    player.position.y += state.verticalSpeed * dt;
    if (player.position.y <= 1.68) {
      player.position.y = 1.68;
      state.verticalSpeed = 0;
      state.grounded = true;
    }
    state.weaponBob += dt * (moving ? (sprint ? 14 : 9) : 2);
    const bob = moving ? Math.sin(state.weaponBob) * .014 : Math.sin(state.weaponBob) * .002;
    weaponRoot.position.set(.025, bob, state.weaponRecoil || 0);
    weaponRoot.rotation.x = moving ? Math.sin(state.weaponBob * .5) * .012 : 0;
    if (state.mouseDown && state.reload <= 0) fire();
    updateCamera();
  }
  function startMatch() {
    if (state.network.enabled) leaveNetworkMatch();
    else removeNetworkPlayers();
    state.mode = "playing";
    state.elapsed = 0; state.kills = 0; state.streak = 0;
    state.health = 100; state.armor = 50; state.lastDamage = 0;
    state.lastHitAt = 0;
    state.reload = 0; state.mouseDown = false; state.nextShot = 0;
    state.weaponIndex = 0;
    weapons[0].ammo = 30; weapons[0].reserve = 90;
    weapons[1].ammo = 6; weapons[1].reserve = 30;
    player.position.set(-5, 1.68, 14.7);
    player.speed.set(0, 0, 0);
    state.yaw = Math.atan2(-5, 14.7); state.pitch = 0; state.verticalSpeed = 0; state.grounded = true;
    state.bots.forEach(bot => {
      bot.health = 100; bot.kills = 0; bot.respawn = 0; bot.root.visible = true;
      bot.root.position.copy(bot.spawn); bot.fire = 2.1 + bot.index * .38;
    });
    state.projectiles.forEach(item => scene.remove(item.mesh));
    state.projectiles = [];
    intro.hidden = true; endCard.hidden = true; pauseCard.hidden = true;
    document.querySelector("#hurt-flash").classList.remove("show");
    updateHud();
    updateCamera();
    if (canvas.requestPointerLock) canvas.requestPointerLock();
    showToast("YOU + 4 TRAINING DRONES · FIRST TO THE LAST SECOND");
  }
  function showResult(won) {
    const multiplayer = state.network.enabled;
    if (multiplayer) leaveNetworkMatch();
    endCard.hidden = false;
    document.querySelector("#end-eyebrow").textContent = won ? "RANGE COMPLETE" : "KNOCKED OUT";
    document.querySelector("#end-title").textContent = won ? "Time's up." : "Back to the locker room.";
    document.querySelector("#end-copy").textContent = `You scored ${state.kills} frag${state.kills === 1 ? "" : "s"} with a ${state.streak}-frag streak. ${multiplayer ? "Local multiplayer match complete." : "This was an offline training run; no online match was played."}`;
  }
  function pause() {
    if (state.mode !== "playing") return;
    state.mode = "paused";
    state.mouseDown = false;
    pauseCard.hidden = false;
  }
  function resume() {
    if (state.mode !== "paused") return;
    state.mode = "playing";
    pauseCard.hidden = true;
    if (canvas.requestPointerLock) canvas.requestPointerLock();
  }
  function drawScoreboard() {
    const card = document.querySelector("#leaderboard");
    if (!held.has("tab") || state.mode !== "playing") {
      card.hidden = true;
      return;
    }
    const players = [{ name: state.network.enabled ? "YOU" : "YOU · LOCAL", score: state.kills, isYou: true }]
      .concat(state.network.enabled
        ? Array.from(state.network.players.values(), remote => ({ name: remote.name, score: remote.kills || 0 }))
        : state.bots.map(bot => ({ name: `${bot.name} · TRAINING BOT`, score: bot.kills })))
      .sort((a, b) => b.score - a.score);
    card.replaceChildren();
    const heading = document.createElement("h3");
    heading.textContent = state.network.enabled ? "LOCAL FREE FOR ALL / LIVE PLAYERS" : "TRAINING RUN / SIMULATED TARGETS";
    card.appendChild(heading);
    players.forEach((entry, index) => {
      const row = document.createElement("p");
      if (entry.isYou) row.className = "you";
      const name = document.createElement("span");
      name.textContent = `${String(index + 1).padStart(2, "0")}  ${entry.name}`;
      const score = document.createElement("b");
      score.textContent = String(entry.score).padStart(2, "0");
      row.append(name, score);
      card.appendChild(row);
    });
    card.hidden = false;
  }
  function tick(dt) {
    if (state.mode === "playing") {
      state.elapsed += dt;
      state.nextShot = Math.max(0, state.nextShot - dt);
      state.lastDamage = Math.max(0, state.lastDamage - dt);
      state.hitFlash = Math.max(0, state.hitFlash - dt);
      state.hurtFlash = Math.max(0, state.hurtFlash - dt);
      state.weaponRecoil = Math.max(0, (state.weaponRecoil || 0) - dt * .34);
      if (state.reload > 0) {
        state.reload -= dt;
        if (state.reload <= 0) {
          const weapon = weapons[state.weaponIndex];
          const amount = Math.min(weapon.magSize - weapon.ammo, weapon.reserve);
          weapon.ammo += amount;
          weapon.reserve -= amount;
          showToast("MAGAZINE READY");
        }
      }
      if (state.health < 100 && state.elapsed - state.lastHitAt > 7) state.health = Math.min(100, state.health + dt * 2);
      updatePlayer(dt);
      if (!state.network.enabled) moveBots(dt);
      pollNetwork(dt);
      state.network.players.forEach(remote => {
        remote.root.position.lerp(remote.target, Math.min(1, dt * 10));
        remote.root.rotation.y += (remote.targetRotation - remote.root.rotation.y) * Math.min(1, dt * 10);
      });
      if (state.elapsed >= clockSeconds) {
        state.mode = "ended";
        state.mouseDown = false;
        if (document.pointerLockElement === canvas) document.exitPointerLock();
        showResult(true);
      }
      updateHud();
    } else {
      state.elapsed += dt * .32;
      camera.position.set(Math.sin(state.elapsed * .12) * 1.3, 2.7 + Math.sin(state.elapsed * .2) * .13, 25.7);
      camera.lookAt(state.menuTarget);
      if (state.mode === "title") {
        state.bots.forEach((bot, i) => {
          bot.body.position.y = Math.sin(state.elapsed * 2 + i) * .05;
          bot.root.rotation.y += dt * .08;
        });
      }
    }
    if (state.mode === "title") {
      state.network.statusTimer += dt;
      if (state.network.statusTimer >= 1.5) {
        state.network.statusTimer = 0;
        refreshServerStatus();
      }
    }
    if (state.mode === "paused") pollNetwork(dt);
    if (state.flashTime > 0) {
      state.flashTime -= dt;
      if (state.flashTime <= 0) {
        state.muzzleFlash.visible = false;
        state.muzzleLight.intensity = 0;
      }
    }
    if (state.hitFlash <= 0) {
      hitmarker.classList.remove("show");
      crosshair.classList.remove("hit");
    }
    if (state.hurtFlash <= 0) document.querySelector("#hurt-flash").classList.remove("show");
    if (state.toastTime > 0) {
      state.toastTime -= dt;
      if (state.toastTime <= 0) toast.classList.remove("show");
    }
    for (const particle of state.particles) {
      particle.life -= dt;
      particle.mesh.position.addScaledVector(particle.velocity, dt);
      particle.velocity.y -= 4.6 * dt;
      particle.mesh.material.transparent = true;
      particle.mesh.material.opacity = Math.max(0, particle.life * 1.8);
    }
    state.particles = state.particles.filter(p => {
      if (p.life > 0) return true;
      scene.remove(p.mesh);
      return false;
    });
    for (const tracer of state.tracers) {
      tracer.life -= dt;
      tracer.line.material.opacity = Math.max(0, tracer.life / .075);
    }
    state.tracers = state.tracers.filter(t => {
      if (t.life > 0) return true;
      scene.remove(t.line);
      t.line.geometry.dispose();
      t.line.material.dispose();
      return false;
    });
    drawScoreboard();
  }
  function frameLoop() {
    const dt = Math.min(clock.getDelta(), .04);
    tick(dt);
    renderer.render(scene, camera);
    requestAnimationFrame(frameLoop);
  }

  window.addEventListener("keydown", event => {
    const key = event.key.toLowerCase();
    if ([" ", "tab", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) event.preventDefault();
    if (!held.has(key)) {
      if (key === "escape" && state.mode === "playing") pause();
      if (key === "r") reload();
      if (key === "1") setWeapon(0);
      if (key === "2") setWeapon(1);
    }
    held.add(key);
  });
  window.addEventListener("keyup", event => held.delete(event.key.toLowerCase()));
  window.addEventListener("blur", () => { held.clear(); state.mouseDown = false; });
  window.addEventListener("pagehide", () => {
    if (!state.network.playerId) return;
    navigator.sendBeacon("/api/match/leave", new Blob(
      [JSON.stringify({ playerId: state.network.playerId })],
      { type: "application/json" }
    ));
  });
  document.addEventListener("mousemove", event => {
    if (state.mode !== "playing" || (document.pointerLockElement !== canvas && !state.dragAim)) return;
    state.yaw -= event.movementX * .00215;
    state.pitch = clamp(state.pitch - event.movementY * .00185, -1.32, 1.32);
  });
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement !== canvas && state.mode === "playing") pause();
  });
  canvas.addEventListener("mousedown", event => {
    if (event.button !== 0 || state.mode !== "playing") return;
    state.dragAim = document.pointerLockElement !== canvas;
    state.mouseDown = true;
    fire();
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) canvas.requestPointerLock();
  });
  window.addEventListener("mouseup", event => {
    if (event.button === 0) {
      state.mouseDown = false;
      if (document.pointerLockElement !== canvas) state.dragAim = false;
    }
  });
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  canvas.addEventListener("click", () => {
    if (state.mode === "playing" && document.pointerLockElement !== canvas && canvas.requestPointerLock) canvas.requestPointerLock();
  });
  window.addEventListener("resize", () => {
    const w = Math.max(1, frame.clientWidth), h = Math.max(1, frame.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  });
  document.querySelector("#play-button").addEventListener("click", startMatch);
  document.querySelector("#again-button").addEventListener("click", startMatch);
  document.querySelector("#multiplayer-button").addEventListener("click", startNetworkMatch);
  document.querySelector("#resume-button").addEventListener("click", resume);
  document.querySelector("#sound-button").addEventListener("click", event => {
    state.soundOn = !state.soundOn;
    event.currentTarget.innerHTML = `${state.soundOn ? "♫" : "♪"} <span>SOUND ${state.soundOn ? "ON" : "OFF"}</span>`;
    event.currentTarget.setAttribute("aria-label", state.soundOn ? "Turn sound off" : "Turn sound on");
    if (state.soundOn) sound(520, .14);
  });
  document.querySelector("#intro-card").addEventListener("keydown", event => event.stopPropagation());

  camera.position.set(0, 2.7, 25.7);
  camera.lookAt(state.menuTarget);
  updateHud();
  refreshServerStatus();
  requestAnimationFrame(frameLoop);
})();

/* Hero: an F1 car drawn as a glowing technical blueprint (x-ray wireframe in the site's
   crimson and pink) that keeps rotating on a turntable, with dimension lines. */
{
  const cv = document.getElementById("car3d");
  if (!window.THREE || !cv) document.body.classList.add("no3d");
  else {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    R.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(30, 1.6, 0.1, 100);

    // ---- blueprint materials: faint additive "glass" faces + bright edge lines
    const BP = (line, face, faceOp, lineOp = 0.95) => ({
      face: new THREE.MeshBasicMaterial({ color: face, transparent: true, opacity: faceOp, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
      line: new THREE.LineBasicMaterial({ color: line, transparent: true, opacity: lineOp, depthWrite: false, blending: THREE.AdditiveBlending }),
    });
    const paint = BP(0xf7b8c6, 0xff3b47, 0.035);
    const white = BP(0xffffff, 0xffd6d9, 0.03);
    const carbon = BP(0xd88896, 0x9b2b2e, 0.03, 0.75);
    const black = BP(0xa05462, 0x000000, 0, 0.55);
    const rubber = BP(0xf7b8c6, 0xff3b47, 0.025, 0.85);
    const rimMat = BP(0xd88896, 0xff3b47, 0.02, 0.6);
    const yellow = BP(0xffd12e, 0xffd12e, 0.05, 0.9);
    const stripe = BP(0xff3b47, 0xff3b47, 0, 0.45);
    const visor = BP(0xffffff, 0xffffff, 0.04);
    const floorMat = BP(0xd88896, 0x9b2b2e, 0.025, 0.6);

    const car = new THREE.Group(); scene.add(car);
    const add = (geo, mat, pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1], parent = car) => {
      const m = new THREE.Mesh(geo, mat.face); m.position.set(...pos); m.rotation.set(...rot); m.scale.set(...scl);
      m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 16), mat.line));
      parent.add(m); return m;
    };
    // lathe along +x: profile = [[radius, distance along x], ...] from back to front
    const lathe = (prof, seg = 16) => { const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), seg); g.rotateZ(-Math.PI / 2); return g; };
    // airfoil extruded across the car (z), chord along x
    const airfoil = (chord, thick, span, camber = 0.06) => {
      const s = new THREE.Shape(), n = 18, up = [], lo = [];
      for (let i = 0; i <= n; i++) {
        const x = i / n, t = 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4), c = camber * 4 * x * (1 - x);
        up.push([x * chord, (c + t) * chord]); lo.push([x * chord, (c - t) * chord]);
      }
      s.moveTo(...up[0]); up.forEach((p) => s.lineTo(...p)); lo.reverse().forEach((p) => s.lineTo(...p));
      const g = new THREE.ExtrudeGeometry(s, { depth: span, bevelEnabled: false, curveSegments: 8 });
      g.translate(-chord / 2, 0, -span / 2); g.rotateY(Math.PI); return g;
    };
    const plate = (pts, depth = 0.025) => { const s = new THREE.Shape(); s.moveTo(...pts[0]); pts.slice(1).forEach((p) => s.lineTo(...p)); return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 }); };
    const rod = (a, b, r = 0.016, mat = carbon) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), m = add(new THREE.CylinderGeometry(r, r, A.distanceTo(B), 8), mat);
      m.position.copy(A).add(B).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()); return m;
    };

    // ---- bodywork
    add(lathe([[0.3, 0], [0.29, 0.4], [0.25, 0.9], [0.19, 1.35], [0.12, 1.7], [0.07, 1.86], [0, 1.92]]), paint, [0.95, 0.36, 0], [0, 0, -0.05], [1, 0.62, 1]);          // nose
    add(lathe([[0.26, 0], [0.38, 0.35], [0.42, 0.9], [0.4, 1.4], [0.32, 1.75], [0, 1.82]]), paint, [-0.75, 0.46, 0], [0, 0, 0], [1, 0.72, 0.95]);                        // monocoque
    add(lathe([[0.05, 0], [0.14, 0.4], [0.3, 1.1], [0.42, 1.65], [0.44, 1.9], [0.38, 2.05], [0, 2.1]]), paint, [-2.3, 0.56, 0], [0, 0, 0], [1, 0.85, 0.82]);             // engine cover
    add(new THREE.BoxGeometry(1.2, 0.34, 0.015), paint, [-1.45, 0.92, 0], [0, 0, 0.12]);                                                                                     // shark fin
    add(lathe([[0.05, 0], [0.12, 0.35], [0.17, 0.62], [0.16, 0.72], [0, 0.74]]), paint, [-0.6, 0.97, 0], [0, 0, 0.05], [1, 1.05, 0.95]);                                  // airbox
    add(new THREE.CircleGeometry(0.11, 24), black, [0.145, 0.98, 0], [0, Math.PI / 2, 0], [1, 1.15, 0.9]);                                                                   // intake
    for (const s of [-1, 1]) {
      add(lathe([[0.04, 0], [0.16, 0.4], [0.27, 1.1], [0.3, 1.7], [0.28, 2.05], [0.18, 2.2], [0, 2.22]]), paint, [-1.55, 0.36, s * 0.55], [0, 0, 0], [1, 0.82, 1.15]);       // sidepod
      add(new THREE.CircleGeometry(0.16, 24), black, [0.66, 0.39, s * 0.55], [0, Math.PI / 2, 0], [1, 0.75, 1.1]);                                                            // sidepod inlet
      add(new THREE.BoxGeometry(0.1, 0.06, 0.12), carbon, [0.35, 0.78, s * 0.52]);                                                                                           // mirror
      rod([0.35, 0.74, s * 0.46], [0.42, 0.55, s * 0.36], 0.012);
    }
    // white livery accents
    add(lathe([[0.31, 0], [0.31, 0.12], [0, 0.13]]), white, [1.55, 0.37, 0], [0, 0, -0.05], [1, 0.6, 1]);
    add(new THREE.BoxGeometry(0.9, 0.02, 0.36), white, [-1.0, 0.77, 0], [0, 0, 0.06]);
    // cockpit, helmet, halo
    add(new THREE.SphereGeometry(0.3, 24, 12), black, [-0.05, 0.71, 0], [0, 0, 0], [1.25, 0.22, 0.78]);
    add(new THREE.SphereGeometry(0.15, 24, 16), yellow, [-0.12, 0.84, 0]);
    add(new THREE.SphereGeometry(0.152, 24, 8, 0, Math.PI * 2, 1.1, 0.5), visor, [-0.12, 0.84, 0], [0, 0, Math.PI / 2]);
    add(new THREE.TorusGeometry(0.34, 0.032, 10, 30, Math.PI), carbon, [-0.18, 0.95, 0], [-Math.PI / 2, 0, -Math.PI / 2], [1, 0.9, 1]);
    rod([0.17, 0.95, 0], [0.32, 0.7, 0], 0.03);
    // floor (coke-bottle outline) and diffuser
    add(plate([[1.0, -0.42], [0.65, -0.95], [-1.3, -0.95], [-1.9, -0.62], [-2.35, -0.5], [-2.35, 0.5], [-1.9, 0.62], [-1.3, 0.95], [0.65, 0.95], [1.0, 0.42]], 0.035), floorMat, [0, 0.13, 0], [Math.PI / 2, 0, 0]);
    for (let k = -2; k <= 2; k++) add(new THREE.BoxGeometry(0.45, 0.16, 0.012), carbon, [-2.3, 0.18, k * 0.2], [0, 0, -0.3]);

    // ---- front wing: three elements + endplates
    add(airfoil(0.55, 0.09, 1.95, 0.05), carbon, [2.55, 0.12, 0], [0, 0, 0.02]);
    add(airfoil(0.36, 0.08, 1.85, 0.08), paint, [2.36, 0.2, 0], [0, 0, 0.3]);
    add(airfoil(0.28, 0.08, 1.75, 0.1), white, [2.22, 0.29, 0], [0, 0, 0.52]);
    for (const s of [-1, 1]) add(plate([[0, 0], [0.78, 0], [0.78, 0.18], [0.5, 0.36], [0, 0.32]]), carbon, [2.15, 0.07, s * 0.985 - 0.0125]);
    rod([2.3, 0.15, 0.14], [2.1, 0.3, 0.12], 0.02); rod([2.3, 0.15, -0.14], [2.1, 0.3, -0.12], 0.02);

    // ---- rear wing: main plane, DRS flap, endplates, beam wing, swan neck
    add(airfoil(0.5, 0.1, 1.18, 0.07), carbon, [-2.42, 1.0, 0], [0, 0, -0.05]);
    const drs = add(airfoil(0.34, 0.08, 1.14, 0.08), paint, [-2.23, 1.12, 0], [0, 0, -0.4]);
    add(airfoil(0.36, 0.08, 1.0, 0.04), carbon, [-2.4, 0.5, 0]);
    for (const s of [-1, 1]) {
      const ep = add(plate([[0, 0], [0.5, 0], [0.58, 0.3], [0.58, 0.68], [0.08, 0.7], [0, 0.45]]), paint, [-2.7, 0.52, s * 0.6 - 0.0125]);
      add(plate([[0.05, 0.52], [0.56, 0.54], [0.56, 0.59], [0.07, 0.57]], 0.03), white, [-2.7, 0.52, s * 0.6 - 0.015]);
    }
    rod([-2.0, 0.65, 0], [-2.35, 1.06, 0], 0.025, carbon);

    // ---- wheels: profiled tyres, rims, compound stripes, suspension
    const wheel = (x, z, r, w, stripe) => {
      const g = new THREE.Group(); g.position.set(x, r, z); car.add(g);
      const prof = [[r * 0.62, -w / 2], [r * 0.9, -w / 2], [r * 0.97, -w / 2 + 0.025], [r, -w / 2 + 0.07], [r, w / 2 - 0.07], [r * 0.97, w / 2 - 0.025], [r * 0.9, w / 2], [r * 0.62, w / 2]];
      const tyre = new THREE.LatheGeometry(prof.map(([a, b]) => new THREE.Vector2(a, b)), 48); tyre.rotateX(Math.PI / 2);
      add(tyre, rubber, [0, 0, 0], [0, 0, 0], [1, 1, 1], g);
      add(new THREE.CylinderGeometry(r * 0.62, r * 0.62, w * 0.86, 32), rimMat, [0, 0, 0], [Math.PI / 2, 0, 0], [1, 1, 1], g);
      for (const s of [-1, 1]) {
        add(new THREE.TorusGeometry(r * 0.8, 0.012, 6, 48), stripe, [0, 0, s * (w / 2 + 0.002)], [0, 0, 0], [1, 1, 1], g);
        add(new THREE.CircleGeometry(r * 0.6, 32), carbon, [0, 0, s * (w * 0.43 + 0.001)], [0, s > 0 ? 0 : Math.PI, 0], [1, 1, 1], g);
      }
      const zi = Math.sign(z) * 0.2;
      rod([x + 0.12, r + 0.08, z - Math.sign(z) * w / 2], [x + 0.45, 0.4, zi]); rod([x - 0.12, r + 0.08, z - Math.sign(z) * w / 2], [x - 0.4, 0.42, zi]);
      rod([x + 0.12, r - 0.1, z - Math.sign(z) * w / 2], [x + 0.45, 0.2, zi]); rod([x - 0.12, r - 0.1, z - Math.sign(z) * w / 2], [x - 0.4, 0.22, zi]);
      return g;
    };
    for (const s of [-1, 1]) { wheel(1.72, s * 0.92, 0.35, 0.36, stripe); wheel(-1.62, s * 0.86, 0.38, 0.46, stripe); }
    car.position.y = 0.0;

    // ---- blueprint floor grid + turntable ring
    const grid = new THREE.GridHelper(12, 24, 0xff3b47, 0x9b2b2e);
    grid.material.transparent = true; grid.material.opacity = 0.16; grid.material.depthWrite = false; scene.add(grid);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff3b47, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.55, 3.6, 128), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.002; scene.add(ring);
    const ticks = new THREE.Group(); scene.add(ticks);
    const tickMat = new THREE.MeshBasicMaterial({ color: 0xffd6d9, transparent: true, opacity: 0.55, depthWrite: false });
    for (let i = 0; i < 72; i++) { const t = new THREE.Mesh(new THREE.PlaneGeometry(i % 6 ? 0.02 : 0.04, i % 6 ? 0.12 : 0.26), tickMat); const a = (i / 72) * Math.PI * 2; t.position.set(Math.cos(a) * 3.8, 0.003, Math.sin(a) * 3.8); t.rotation.set(-Math.PI / 2, 0, -a + Math.PI / 2); ticks.add(t); }

    // ---- dimension lines that turn with the car
    const dimMat = new THREE.LineBasicMaterial({ color: 0xf7b8c6, transparent: true, opacity: 0.65, depthWrite: false });
    const seg = (pts) => { const g = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))); car.add(new THREE.LineSegments(g, dimMat)); };
    const label = (text, pos) => {
      const c = document.createElement("canvas"); c.width = 512; c.height = 96;
      const x = c.getContext("2d"); x.font = "500 44px 'JetBrains Mono', monospace"; x.textAlign = "center"; x.textBaseline = "middle";
      x.fillStyle = "#ffd6d9"; x.shadowColor = "#ff3b47"; x.shadowBlur = 14; x.fillText(text, 256, 48);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, depthTest: false }));
      sp.scale.set(1.5, 0.28, 1); sp.position.set(...pos); car.add(sp);
    };
    { // wheelbase, along one side
      const z = 1.42, y = 0.02, x0 = -1.62, x1 = 1.72;
      seg([[x0, y, z], [x1, y, z], [x0, y, z - 0.12], [x0, y, z + 0.12], [x1, y, z - 0.12], [x1, y, z + 0.12], [x0, y, 0.86 + 0.23], [x0, y, z], [x1, y, 0.92 + 0.18], [x1, y, z]]);
      label("WHEELBASE 3400 MM", [0.05, 0.22, z]);
    }
    { // overall length, other side
      const z = -1.42, y = 0.02, x0 = -2.72, x1 = 2.83;
      seg([[x0, y, z], [x1, y, z], [x0, y, z - 0.12], [x0, y, z + 0.12], [x1, y, z - 0.12], [x1, y, z + 0.12]]);
      label("LENGTH 5600 MM", [0.05, 0.22, z]);
    }
    { // width, in front of the nose
      const x = 3.25, y = 0.02, z0 = -1.0, z1 = 1.0;
      seg([[x, y, z0], [x, y, z1], [x - 0.12, y, z0], [x + 0.12, y, z0], [x - 0.12, y, z1], [x + 0.12, y, z1]]);
      label("WIDTH 1900 MM", [x + 0.15, 0.22, 0]);
    }
    { // height marker behind the rear wing
      const x = -3.05, z = 0;
      seg([[x, 0, z], [x, 1.22, z], [x - 0.1, 0, z], [x + 0.1, 0, z], [x - 0.1, 1.22, z], [x + 0.1, 1.22, z]]);
      label("H 950 MM", [x - 0.1, 1.45, z]);
    }

    const lab = document.getElementById("herolab"), cap = document.getElementById("herocam");
    if (lab) lab.textContent = "APEX-26 // TECHNICAL BLUEPRINT";
    const fit = () => { const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return; R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
    const roHero = new ResizeObserver(fit); roHero.observe(cv);
    let visible = true, last = performance.now(), yaw = -0.7;
    const spin = reduce ? 0.14 : 0.38;   // rad/s; it keeps turning either way
    const ioHero = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); ioHero.observe(cv);

    function frame(t) {
      requestAnimationFrame(frame);
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      if (!visible) return;
      yaw += dt * spin; ticks.rotation.y -= dt * spin * 0.5;
      ringMat.opacity = 0.7 + 0.25 * Math.sin(t / 700);
      car.rotation.y = yaw;
      drs.rotation.z = -0.4 + (reduce ? 0 : -0.5 * Math.max(0, Math.sin(t / 1400)));     // DRS opens and shuts
      if (cap) cap.textContent = drs.rotation.z < -0.6 ? "DRS · OPEN" : `AUTO-ROTATE · ${String(Math.round(((yaw * 180 / Math.PI) % 360 + 360) % 360)).padStart(3, "0")}°`;
      cam.position.set(6.6, 2.6 + (reduce ? 0 : Math.sin(t / 3000) * 0.25), 6.6);
      cam.lookAt(0, 0.38, 0);
      R.render(scene, cam);
    }
    fit(); requestAnimationFrame(frame);
  }
}

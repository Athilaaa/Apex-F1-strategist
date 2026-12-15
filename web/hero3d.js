/* Hero: a low-poly wireframe race car in 3D. Drag to rotate; the DRS flap opens and closes. */
{
  const cv = document.getElementById("car3d");
  if (!window.THREE || !cv) document.body.classList.add("no3d");
  else {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const R = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    R.setPixelRatio(Math.min(devicePixelRatio, 2));
    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(30, 1.6, 0.1, 100);
    cam.position.set(7.2, 3.4, 7.2); cam.lookAt(0, 0.35, 0);
    const car = new THREE.Group(); scene.add(car);
    const line = new THREE.LineBasicMaterial({ color: 0xffffff });
    const face = new THREE.MeshBasicMaterial({ color: 0x5a1416, transparent: true, opacity: 0.6, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const faceHi = face.clone(); faceHi.color.set(0x9b2b2e); faceHi.opacity = 0.75;

    function part(geo, [x, y, z], [rx, ry, rz] = [0, 0, 0], mat = face, parent = car) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(geo, mat));
      g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), line));
      g.position.set(x, y, z); g.rotation.set(rx, ry, rz); parent.add(g); return g;
    }
    // box whose -x end is scaled down (a nose, a tapering engine cover)
    function taper(w, h, d, fy, fz, dropY = 0) {
      const g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) if (p.getX(i) < 0) { p.setY(i, p.getY(i) * fy - dropY); p.setZ(i, p.getZ(i) * fz); }
      p.needsUpdate = true; return g;
    }
    const B = (w, h, d) => new THREE.BoxGeometry(w, h, d);

    part(taper(1.6, 0.22, 0.38, 0.5, 0.35, 0.04), [-2.2, 0.3, 0]);            // nose
    part(taper(1.7, 0.44, 0.66, 0.55, 0.6), [-0.75, 0.4, 0], undefined, faceHi); // monocoque
    part(taper(2.0, 0.56, 0.78, 0.4, 0.3), [1.0, 0.44, 0], [0, Math.PI, 0], faceHi); // engine cover
    part(taper(0.7, 0.36, 0.32, 0.55, 0.75), [0.1, 0.86, 0], [0, Math.PI, 0]);   // airbox
    for (const s of [-1, 1]) part(taper(1.4, 0.34, 0.4, 0.6, 0.7), [0.4, 0.3, s * 0.54], [0, Math.PI, 0]); // sidepods
    part(B(3.6, 0.03, 1.5), [0.1, 0.12, 0]);                                     // floor
    part(B(0.48, 0.04, 2.0), [-2.95, 0.11, 0]);                                  // front wing
    part(B(0.32, 0.04, 1.86), [-2.78, 0.2, 0], [0, 0, 0.28]);
    for (const s of [-1, 1]) part(B(0.55, 0.24, 0.03), [-2.9, 0.2, s * 1.0]);
    part(B(0.45, 0.04, 1.18), [2.3, 0.95, 0]);                                   // rear wing main plane
    const drs = part(B(0.32, 0.04, 1.12), [2.14, 1.08, 0], [0, 0, -0.3]);        // DRS flap
    for (const s of [-1, 1]) part(B(0.75, 0.58, 0.03), [2.22, 0.86, s * 0.6]);
    part(B(0.1, 0.5, 0.05), [2.18, 0.62, 0]);
    part(new THREE.TorusGeometry(0.34, 0.03, 6, 18, Math.PI), [-0.42, 0.74, 0], [-Math.PI / 2, 0, Math.PI / 2]); // halo
    part(B(0.04, 0.16, 0.04), [-0.75, 0.68, 0]);

    const wheels = [];
    for (const [x, r, w, z] of [[-1.9, 0.34, 0.36, 0.9], [1.7, 0.39, 0.46, 0.84]]) for (const s of [-1, 1]) {
      const hub = new THREE.Group(); hub.position.set(x, r, s * z); hub.rotation.x = Math.PI / 2; car.add(hub);
      const wh = part(new THREE.CylinderGeometry(r, r, w, 20, 1), [0, 0, 0], [0, 0, 0], face, hub);
      part(new THREE.CylinderGeometry(r * 0.55, r * 0.55, w + 0.02, 10, 1), [0, 0, 0], [0, 0, 0], faceHi, wh);
      wheels.push(wh);
      const arm = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, r, s * (z - w / 2)), new THREE.Vector3(x + (x < 0 ? 0.5 : -0.4), 0.42, s * 0.3)]);
      car.add(new THREE.Line(arm, line));
    }
    const grid = new THREE.GridHelper(16, 32, 0xffb3b6, 0xffffff);
    grid.material.transparent = true; grid.material.opacity = 0.18; scene.add(grid);
    car.position.y = 0.02;

    let yaw = -0.6, drag = null, last = performance.now(), visible = true;
    cv.addEventListener("pointerdown", (e) => { drag = e.clientX; cv.setPointerCapture(e.pointerId); cv.style.cursor = "grabbing"; });
    cv.addEventListener("pointermove", (e) => { if (drag !== null) { yaw += (e.clientX - drag) * 0.01; drag = e.clientX; } });
    const up = () => { drag = null; cv.style.cursor = "grab"; };
    cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);

    const fit = () => { const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return; R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
    const roCar = new ResizeObserver(fit); roCar.observe(cv);
    const ioCar = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); ioCar.observe(cv);

    function frame(t) {
      requestAnimationFrame(frame);
      const dt = Math.min(0.05, (t - last) / 1000); last = t;
      if (!visible) return;
      if (!reduce && drag === null) yaw += dt * 0.35;
      car.rotation.y = yaw;
      if (!reduce) {
        wheels.forEach((w) => (w.rotation.y -= dt * 9));
        drs.rotation.z = -0.3 - 0.55 * Math.max(0, Math.sin(t / 900));      // DRS opens and shuts
        grid.position.x = ((t / 120) % 0.5) * (Math.cos(yaw) > 0 ? 1 : -1) * 0;
      }
      R.render(scene, cam);
    }
    fit(); requestAnimationFrame(frame);
  }
}

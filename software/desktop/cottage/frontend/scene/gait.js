// 3D Soft-Clay Articulated Walk & Run Gait Renderer for Liukanshan
// Faithfully models the contralateral arm swing, knee-flexion foot clearance,
// periodic eye blink (walk), and 90-degree bent-elbow clenched-fist pump + heel kick (run)
// observed in the kanshan-walking and kanshan-running-v2 reference videos.

(function exposeGait(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KanshanGait = api;
})(globalThis, () => {

  function sampleLeg(cycle, isRun) {
    // cycle in [0, 1): 0..0.52 is stance (foot sweeps front -> back), 0.52..1 is swing (knee bends & lifts forward)
    const n = ((cycle % 1) + 1) % 1;
    if (!isRun) {
      const stanceEnd = 0.54;
      if (n < stanceEnd) {
        const p = n / stanceEnd;
        const ease = p * (2 - p);
        const hip = 0.44 - 0.86 * ease; // +25 deg forward -> -24 deg back
        const knee = -0.08 - 0.14 * Math.sin(p * Math.PI); // slight natural knee give (shin bends backward = negative in +X facing)
        const ankle = p < 0.2 ? 0.16 * (1 - p / 0.2) : (p > 0.78 ? -0.22 * ((p - 0.78) / 0.22) : 0);
        return { hip, knee, ankle };
      }
      const s = (n - stanceEnd) / (1 - stanceEnd);
      const smooth = s * s * (3 - 2 * s);
      const hip = -0.42 + 0.86 * smooth;
      // Swing phase: lift knee & flex shin backward (-0.78 rad ~ 45 deg) to clear ground, then extend heel-first
      const knee = -0.78 * Math.sin(s * Math.PI) ** 0.9;
      const ankle = 0.22 * Math.sin(Math.max(0, s - 0.45) / 0.55 * Math.PI);
      return { hip, knee, ankle };
    }

    // Running gait: shorter ground contact (0..0.38), dynamic aerial & high heel-kick swing (0.38..1)
    const contactEnd = 0.38;
    if (n < contactEnd) {
      const p = n / contactEnd;
      const hip = 0.68 - 1.48 * p; // +39 deg front plant -> -46 deg powerful rear push-off
      const knee = -0.22 - 0.20 * Math.sin(p * Math.PI);
      const ankle = p > 0.6 ? -0.35 * ((p - 0.6) / 0.4) : 0.12 * (1 - p);
      return { hip, knee, ankle };
    }
    const s = (n - contactEnd) / (1 - contactEnd);
    const smooth = s * s * (3 - 2 * s);
    // High knee drive at end of swing (+0.92 rad ~ 53 deg)
    const hip = -0.80 + 1.72 * smooth + 0.16 * Math.sin(s * Math.PI);
    // High heel kick toward tail right after push-off (-1.22 rad ~ 70 deg), opening as thigh drives up
    const kickCurve = Math.sin(Math.min(1, s * 1.15) * Math.PI);
    const knee = -0.24 - 1.02 * kickCurve;
    const ankle = s > 0.65 ? 0.24 * ((s - 0.65) / 0.35) : -0.22;
    return { hip, knee, ankle };
  }

  function sampleArm(cycle, isRun) {
    // In human/biped contralateral gait, arm is in phase with OPPOSITE leg.
    const a = Math.sin(cycle * Math.PI * 2);
    if (!isRun) {
      // Relaxed pendulum swing with soft natural forward elbow curve (+angle bends forearm forward in +X facing)
      const shoulder = 0.46 * a - 0.04;
      const elbow = 0.28 + 0.18 * Math.max(0, a);
      return { shoulder, elbow, fist: false };
    }
    // Running: ~90-degree bent elbow with clenched round fist pumping chest-high forward & hip-back!
    const shoulder = 0.82 * a - 0.10;
    const elbow = 1.44 + 0.22 * a; // ~82 to 95 degrees forward elbow bend!
    return { shoulder, elbow, fist: true };
  }

  function drawCharcoalCapsule(ctx, x1, y1, x2, y2, r1, r2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    ctx.beginPath();
    const ang = Math.atan2(dy, dx);
    ctx.arc(x1, y1, r1, ang + Math.PI / 2, ang - Math.PI / 2);
    ctx.arc(x2, y2, r2, ang - Math.PI / 2, ang + Math.PI / 2);
    ctx.closePath();
    const grad = ctx.createLinearGradient(x1 + nx * r1, y1 + ny * r1, x1 - nx * r1, y1 - ny * r1);
    grad.addColorStop(0, '#383C42');
    grad.addColorStop(0.45, '#22252A');
    grad.addColorStop(1, '#141619');
    ctx.fillStyle = grad;
    ctx.fill();
  }

  function drawLeg(ctx, hx, hy, angles, scaleFactor) {
    const thighLen = 31 * scaleFactor;
    const shinLen = 30 * scaleFactor;
    // hip=0 points straight down (0, +1). Positive hip swings forward (+X).
    const kx = hx + Math.sin(angles.hip) * thighLen;
    const ky = hy + Math.cos(angles.hip) * thighLen;
    const shinAngle = angles.hip + angles.knee;
    const ax = kx + Math.sin(shinAngle) * shinLen;
    const ay = ky + Math.cos(shinAngle) * shinLen;

    drawCharcoalCapsule(ctx, hx, hy, kx, ky, 14.5 * scaleFactor, 13 * scaleFactor);
    drawCharcoalCapsule(ctx, kx, ky, ax, ay, 12.5 * scaleFactor, 11.5 * scaleFactor);

    // Chunky 3D soft-clay rounded boot
    ctx.save();
    ctx.translate(ax, ay + 2 * scaleFactor);
    ctx.rotate(-angles.ankle * 0.85 - shinAngle * 0.18);
    ctx.beginPath();
    ctx.ellipse(6.5 * scaleFactor, 1 * scaleFactor, 20.5 * scaleFactor, 11.5 * scaleFactor, 0, 0, Math.PI * 2);
    const bootGrad = ctx.createRadialGradient(
      2 * scaleFactor, -5 * scaleFactor, 2 * scaleFactor,
      6 * scaleFactor, 2 * scaleFactor, 22 * scaleFactor
    );
    bootGrad.addColorStop(0, '#434850');
    bootGrad.addColorStop(0.45, '#23262B');
    bootGrad.addColorStop(1, '#121417');
    ctx.fillStyle = bootGrad;
    ctx.fill();
    ctx.restore();
  }

  function drawArm(ctx, sx, sy, angles, scaleFactor, castShadowOnBody) {
    const upperLen = 36 * scaleFactor;
    const foreLen = (angles.fist ? 32 : 35) * scaleFactor;
    const ex = sx + Math.sin(angles.shoulder) * upperLen;
    const ey = sy + Math.cos(angles.shoulder) * upperLen;
    const foreAngle = angles.shoulder + angles.elbow;
    const wx = ex + Math.sin(foreAngle) * foreLen;
    const wy = ey + Math.cos(foreAngle) * foreLen;

    if (castShadowOnBody) {
      ctx.save();
      ctx.strokeStyle = 'rgba(26, 32, 44, 0.13)';
      ctx.lineWidth = 24 * scaleFactor;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(sx + 5, sy + 7);
      ctx.lineTo(ex + 5, ey + 7);
      ctx.lineTo(wx + 5, wy + 7);
      ctx.stroke();
      ctx.restore();
    }

    drawCharcoalCapsule(ctx, sx, sy, ex, ey, 12.5 * scaleFactor, 11.5 * scaleFactor);
    drawCharcoalCapsule(ctx, ex, ey, wx, wy, 11.5 * scaleFactor, 10.5 * scaleFactor);

    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(-foreAngle);
    if (angles.fist) {
      // Sculpted round clenched fist (running video!)
      ctx.beginPath();
      ctx.ellipse(2 * scaleFactor, 2 * scaleFactor, 14.5 * scaleFactor, 13 * scaleFactor, 0.2, 0, Math.PI * 2);
      const fistGrad = ctx.createRadialGradient(-3 * scaleFactor, -4 * scaleFactor, 2, 2 * scaleFactor, 2 * scaleFactor, 16 * scaleFactor);
      fistGrad.addColorStop(0, '#464B54');
      fistGrad.addColorStop(0.55, '#23262B');
      fistGrad.addColorStop(1, '#121417');
      ctx.fillStyle = fistGrad;
      ctx.fill();
    } else {
      // Relaxed 3-lobed soft-clay paw (walking video!)
      ctx.beginPath();
      ctx.ellipse(0, 4 * scaleFactor, 12 * scaleFactor, 13.5 * scaleFactor, 0, 0, Math.PI * 2);
      ctx.ellipse(7 * scaleFactor, 5 * scaleFactor, 5.5 * scaleFactor, 7.5 * scaleFactor, -0.35, 0, Math.PI * 2);
      ctx.ellipse(-6 * scaleFactor, 6 * scaleFactor, 5 * scaleFactor, 7 * scaleFactor, 0.3, 0, Math.PI * 2);
      const pawGrad = ctx.createRadialGradient(-2 * scaleFactor, -2 * scaleFactor, 2, 0, 4 * scaleFactor, 16 * scaleFactor);
      pawGrad.addColorStop(0, '#41464E');
      pawGrad.addColorStop(0.6, '#22252A');
      pawGrad.addColorStop(1, '#131518');
      ctx.fillStyle = pawGrad;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawTorsoAndHead(ctx, cx, hipY, lean, tailBounce, blinkAmount, squintAmount) {
    ctx.save();
    ctx.translate(cx, hipY);
    ctx.rotate(lean);

    // 1. Fluffy round 3D white tail at lower back
    const tx = -66, ty = -24 + tailBounce;
    ctx.beginPath();
    ctx.arc(tx, ty, 22, 0, Math.PI * 2);
    const tailGrad = ctx.createRadialGradient(tx - 6, ty - 8, 3, tx, ty, 24);
    tailGrad.addColorStop(0, '#FFFFFF');
    tailGrad.addColorStop(0.65, '#ECEFF4');
    tailGrad.addColorStop(1, '#CFD5DF');
    ctx.fillStyle = tailGrad;
    ctx.fill();

    // 2. Far ear (slightly behind right-front crown)
    ctx.beginPath();
    ctx.moveTo(6, -212);
    ctx.quadraticCurveTo(26, -264, 42, -258);
    ctx.quadraticCurveTo(56, -252, 52, -198);
    ctx.closePath();
    const farEarGrad = ctx.createLinearGradient(16, -260, 48, -200);
    farEarGrad.addColorStop(0, '#F7F8FA');
    farEarGrad.addColorStop(1, '#DCE1E9');
    ctx.fillStyle = farEarGrad;
    ctx.fill();

    // 3. Chubby 3/4-profile soft-clay white capsule-pear body + seamlessly blended near ear
    ctx.beginPath();
    ctx.moveTo(-52, -196);
    // Near ear rising cleanly on upper-left crown
    ctx.quadraticCurveTo(-48, -262, -28, -262);
    ctx.quadraticCurveTo(-10, -262, -2, -214);
    // Forehead saddle between ears -> gentle 3/4 brow & cheek contour
    ctx.quadraticCurveTo(22, -216, 46, -204);
    ctx.bezierCurveTo(68, -190, 74, -142, 74, -84);
    // Plump rounded front belly curving smoothly under hip
    ctx.bezierCurveTo(75, -24, 52, 10, 4, 10);
    // Rounded lower rear & smooth back curve
    ctx.bezierCurveTo(-48, 10, -70, -22, -68, -84);
    ctx.bezierCurveTo(-66, -140, -60, -176, -52, -196);
    ctx.closePath();

    const bodyGrad = ctx.createRadialGradient(18, -168, 18, -6, -96, 178);
    bodyGrad.addColorStop(0, '#FFFFFF');
    bodyGrad.addColorStop(0.52, '#F7F8FA');
    bodyGrad.addColorStop(0.82, '#E7EBF1');
    bodyGrad.addColorStop(1, '#D5DBE4');
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Subtle soft rim highlight along front chest & brow
    ctx.save();
    ctx.clip();
    const rimGrad = ctx.createLinearGradient(76, -160, 34, -140);
    rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.65)');
    rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = rimGrad;
    ctx.fillRect(28, -220, 54, 230);
    ctx.restore();

    // 4. Soft ambient contact shadow under the big round nose
    ctx.beginPath();
    ctx.ellipse(62, -142, 26, 22, 0.12, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(25, 32, 44, 0.12)';
    ctx.fill();

    // 5. Expressive eyes (near eye + subtle 3/4 far eye)
    const eyeScaleY = Math.max(0.12, 1 - Math.max(blinkAmount, squintAmount * 0.62));
    // Near eye
    ctx.save();
    ctx.translate(16, -160);
    if (squintAmount > 0.2) ctx.rotate(0.16 * squintAmount);
    ctx.scale(1, eyeScaleY);
    ctx.beginPath();
    ctx.ellipse(0, 0, 5.2, 7.6, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#181A1E';
    ctx.fill();
    if (eyeScaleY > 0.45) {
      ctx.beginPath();
      ctx.arc(-1.5, -2.5, 1.7, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fill();
    }
    ctx.restore();

    // 6. Iconic oversized 3D matte-charcoal sphere nose
    ctx.save();
    ctx.translate(66, -150);
    ctx.beginPath();
    ctx.ellipse(0, 0, 29, 25, -0.06, 0, Math.PI * 2);
    const noseGrad = ctx.createRadialGradient(-9, -9, 3, 0, 0, 31);
    noseGrad.addColorStop(0, '#4C515B');
    noseGrad.addColorStop(0.32, '#282B31');
    noseGrad.addColorStop(0.78, '#15171A');
    noseGrad.addColorStop(1, '#0C0D0F');
    ctx.fillStyle = noseGrad;
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  function drawKanshanGait(ctx, width, height, options = {}) {
    const {
      mode = 'walk',     // 'walk' | 'run' | 'prep' | 'brake'
      phase = 0,         // radians (0..2PI is one full stride cycle)
      facing = 1,        // 1 = right, -1 = left
      progress = 0,      // 0..1 for 'prep' or 'brake'
      alignBottom = false,
      now = performance.now()
    } = options;

    ctx.clearRect(0, 0, width, height);
    const unit = alignBottom ? (height * 0.955) / 340 : Math.min(width / 376, height / 382);
    const isRun = mode === 'run';
    const cycle = ((phase / (Math.PI * 2)) % 1 + 1) % 1;

    let lean = 0.045;
    let bob = 0;
    let squint = 0;
    let blink = 0;
    let nearLeg, farLeg, nearArm, farArm;

    if (mode === 'prep') {
      // 00:00 of running video: determined squat & elbow pull-back anticipation
      const p = Math.sin(Math.min(1, progress) * Math.PI);
      lean = 0.08 * p;
      bob = -9 * p;
      squint = 0.72 * p;
      nearLeg = { hip: -0.22 * p, knee: -0.34 * p, ankle: 0.15 * p };
      farLeg = { hip: 0.28 * p, knee: -0.28 * p, ankle: -0.1 * p };
      nearArm = { shoulder: -0.38 * p, elbow: 1.25 * p + 0.2, fist: true };
      farArm = { shoulder: 0.25 * p, elbow: 1.20 * p + 0.2, fist: true };
    } else if (mode === 'brake') {
      const p = 1 - Math.min(1, progress);
      lean = -0.06 * p;
      bob = -5 * Math.sin(progress * Math.PI);
      nearLeg = { hip: 0.30 * p, knee: -0.24 * p, ankle: 0.14 * p };
      farLeg = { hip: -0.24 * p, knee: -0.18 * p, ankle: 0 };
      nearArm = { shoulder: 0.35 * p, elbow: 0.75 * p + 0.2, fist: false };
      farArm = { shoulder: -0.25 * p, elbow: 0.65 * p + 0.2, fist: false };
    } else if (isRun) {
      lean = 0.165 + 0.025 * Math.sin(phase * 2);
      const wave = Math.sin(phase * 2 - 0.4);
      bob = wave > 0 ? 11.5 * wave : 4.2 * wave;
      squint = 0.18;
      nearLeg = sampleLeg(cycle, true);
      farLeg = sampleLeg(cycle + 0.5, true);
      // Contralateral arm pump: nearArm matches farLeg phase (cycle + 0.5), farArm matches nearLeg phase (cycle)
      nearArm = sampleArm(cycle + 0.5, true);
      farArm = sampleArm(cycle, true);
    } else {
      // Smooth strolling walk + periodic peaceful blink (every ~3.4s)
      lean = 0.042 + 0.016 * Math.sin(phase * 2);
      bob = 4.2 * Math.abs(Math.cos(phase)) - 2.0;
      const blinkWindow = (now % 3400) / 3400;
      if (blinkWindow > 0.46 && blinkWindow < 0.52) {
        blink = Math.sin(((blinkWindow - 0.46) / 0.06) * Math.PI);
      }
      nearLeg = sampleLeg(cycle, false);
      farLeg = sampleLeg(cycle + 0.5, false);
      nearArm = sampleArm(cycle + 0.5, false);
      farArm = sampleArm(cycle, false);
    }

    ctx.save();
    if (alignBottom) {
      ctx.translate(width / 2, height - 6);
      ctx.scale((facing < 0 ? -1 : 1) * unit, unit);
    } else {
      ctx.translate(width / 2, 0);
      ctx.scale((facing < 0 ? -1 : 1) * unit, unit);
    }

    const cx = -8;
    const baseHipY = alignBottom ? -76 : 286;
    const hipY = baseHipY - bob;

    // Shoulder positions follow torso lean around hip pivot
    const cosL = Math.cos(lean), sinL = Math.sin(lean);
    const rotX = (dx, dy) => cx + dx * cosL - dy * sinL;
    const rotY = (dx, dy) => hipY + dx * sinL + dy * cosL;

    // 1. Far arm (peeks out in front of chest on forward swing!)
    drawArm(ctx, rotX(32, -104), rotY(32, -104), farArm, 0.94, false);
    // 2. Far leg
    drawLeg(ctx, cx + 18, hipY - 2, farLeg, 0.96);
    // 3. Near leg
    drawLeg(ctx, cx - 12, hipY, nearLeg, 1.0);
    // 4. 3D Soft-Clay Torso, Tail, Ears, Eye & Sphere Nose
    drawTorsoAndHead(ctx, cx, hipY, lean, -bob * 0.25, blink, squint);
    // 5. Near arm (swings in front of white torso with soft cast shadow!)
    drawArm(ctx, rotX(-16, -100), rotY(-16, -100), nearArm, 1.0, true);

    ctx.restore();
    return { lift: Math.max(0, bob) };
  }

  return { drawKanshanGait };
});

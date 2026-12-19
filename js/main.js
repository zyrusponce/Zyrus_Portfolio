(function () {
  const $ = (s) => document.querySelector(s);
  const root = document.documentElement;
  $("#theme").onclick = () => {
    root.dataset.theme = isDark() ? "light" : "dark";
  };
  function isDark() {
    return root.dataset.theme !== "light";
  }

  /* ---------- Smoke: fluid sim (cursor moves the air) with a 2D fallback ---------- */
  const sc = $("#smoke"),
    sc2 = $("#smoke2");
  let W,
    H,
    dpr = 1,
    onResize = null;
  const Q = 0.6;
  function size() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    W = innerWidth;
    H = innerHeight;
    for (const c of [sc, sc2]) {
      c.width = Math.round(W * Q);
      c.height = Math.round(H * Q);
    }
    if (onResize) onResize();
  }
  size();
  let fluidOn = false,
    fallbackOn = false;
  function initFluid() {
    const gl = sc.getContext("webgl2", { antialias: false, alpha: false });
    if (!(
      gl &&
      (gl.getExtension("EXT_color_buffer_float") ||
        gl.getExtension("EXT_color_buffer_half_float"))
    ))
      return false;
    try {
      const VS = `#version 300 es
precision highp float;
in vec2 aP;out vec2 vUv,vL,vR,vT,vB;uniform vec2 tx;
void main(){vUv=aP*.5+.5;vL=vUv-vec2(tx.x,0.);vR=vUv+vec2(tx.x,0.);vT=vUv+vec2(0.,tx.y);vB=vUv-vec2(0.,tx.y);gl_Position=vec4(aP,0.,1.);}`;
      const HD = `#version 300 es
precision highp float;precision highp sampler2D;
in vec2 vUv,vL,vR,vT,vB;out vec4 o;uniform vec2 tx;
`;
      const NZ = `float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<4;i++){v+=a*n(p);p=m*p;a*=.5;}return v;}
`;
      const vsh = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vsh, VS);
      gl.compileShader(vsh);
      function prog(fs) {
        const p = gl.createProgram(),
          f = gl.createShader(gl.FRAGMENT_SHADER);
        gl.shaderSource(f, HD + fs);
        gl.compileShader(f);
        gl.attachShader(p, vsh);
        gl.attachShader(p, f);
        gl.bindAttribLocation(p, 0, "aP");
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS))
          throw new Error(gl.getShaderInfoLog(f) || "link");
        p.c = {};
        return p;
      }
      const P = {
        splat:
          prog(`uniform sampler2D uB;uniform float asp,rad;uniform vec2 pt;uniform vec3 col;
void main(){vec2 p=vUv-pt;p.x*=asp;o=vec4(texture(uB,vUv).xyz+exp(-dot(p,p)/rad)*col,1.);}`),
        force: prog(`uniform sampler2D uV,uD;uniform float dt,tm;
void main(){vec2 v=texture(uV,vUv).xy;float d=min(texture(uD,vUv).r,1.5);
v.y+=dt*d*16.;v.x+=dt*d*sin(tm*.5+vUv.y*7.+vUv.x*3.)*9.;o=vec4(v,0.,1.);}`),
        curl: prog(`uniform sampler2D uV;
void main(){float L=texture(uV,vL).y,R=texture(uV,vR).y,T=texture(uV,vT).x,B=texture(uV,vB).x;o=vec4(.5*(R-L-T+B),0.,0.,1.);}`),
        vort: prog(`uniform sampler2D uV,uC;uniform float cu,dt;
void main(){float L=texture(uC,vL).x,R=texture(uC,vR).x,T=texture(uC,vT).x,B=texture(uC,vB).x,C=texture(uC,vUv).x;
vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L));f/=length(f)+.0001;f*=cu*C;f.y*=-1.;
vec2 v=texture(uV,vUv).xy+f*dt;o=vec4(clamp(v,-1000.,1000.),0.,1.);}`),
        div: prog(`uniform sampler2D uV;
void main(){float L=texture(uV,vL).x,R=texture(uV,vR).x,T=texture(uV,vT).y,B=texture(uV,vB).y;vec2 C=texture(uV,vUv).xy;
if(vL.x<0.)L=-C.x;if(vR.x>1.)R=-C.x;if(vT.y>1.)T=-C.y;if(vB.y<0.)B=-C.y;o=vec4(.5*(R-L+T-B),0.,0.,1.);}`),
        clear: prog(
          `uniform sampler2D uX;uniform float k;void main(){o=k*texture(uX,vUv);}`,
        ),
        pres: prog(`uniform sampler2D uP,uDv;
void main(){float L=texture(uP,vL).x,R=texture(uP,vR).x,T=texture(uP,vT).x,B=texture(uP,vB).x;float dv=texture(uDv,vUv).x;o=vec4((L+R+B+T-dv)*.25,0.,0.,1.);}`),
        grad: prog(`uniform sampler2D uP,uV;
void main(){float L=texture(uP,vL).x,R=texture(uP,vR).x,T=texture(uP,vT).x,B=texture(uP,vB).x;vec2 v=texture(uV,vUv).xy-vec2(R-L,T-B);o=vec4(v,0.,1.);}`),
        adv: prog(`uniform sampler2D uV,uS;uniform float dt,ds;
void main(){vec2 c=vUv-dt*texture(uV,vUv).xy*tx;o=texture(uS,c)/(1.+ds*dt);}`),
        emit: prog(
          `uniform sampler2D uS;uniform float asp,tm,dt;
` +
            NZ +
            `void main(){vec2 p=vec2(vUv.x*asp*3.,vUv.y*2.);
float n1=fbm(p+vec2(tm*.12,-tm*.08));float n2=fbm(p*2.3+vec2(-tm*.1,tm*.15)+n1*2.);
float pat=smoothstep(.36,.78,n1*.6+n2*.5);float m=1.-smoothstep(0.,.45,vUv.y);
o=vec4(texture(uS,vUv).r+pat*m*2.*dt,0.,0.,1.);}`,
        ),
        show: prog(`uniform sampler2D uD;uniform float dk;
void main(){float a=1.-exp(-texture(uD,vUv).r*.8);vec3 col;
if(dk>.5){vec3 bg=vec3(.027,.078,.05),lo=vec3(.09,.32,.21),hi=vec3(.62,.82,.72);
col=mix(bg,lo,smoothstep(0.,.5,a));col=mix(col,hi,smoothstep(.5,1.,a)*.55);}
else{col=mix(vec3(1.),vec3(.36,.6,.46),a*.5);}
o=vec4(col,1.);}`),
      };
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        gl.STATIC_DRAW,
      );
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.enableVertexAttribArray(0);
      let cur;
      const use = (p) => {
        cur = p;
        gl.useProgram(p);
      };
      const loc = (n) =>
        n in cur.c ? cur.c[n] : (cur.c[n] = gl.getUniformLocation(cur, n));
      const u1 = (n, a) => gl.uniform1f(loc(n), a),
        u2 = (n, a, b) => gl.uniform2f(loc(n), a, b),
        u3 = (n, a, b, c) => gl.uniform3f(loc(n), a, b, c);
      const ut = (n, f, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, f.t);
        gl.uniform1i(loc(n), i);
      };
      function mk(w, h) {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA16F,
          w,
          h,
          0,
          gl.RGBA,
          gl.HALF_FLOAT,
          null,
        );
        const f = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          t,
          0,
        );
        if (
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
        )
          throw new Error("fbo");
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return { t, f, w, h };
      }
      const dbl = (w, h) => {
        const d = {
          read: mk(w, h),
          write: mk(w, h),
          swap() {
            const x = d.read;
            d.read = d.write;
            d.write = x;
          },
        };
        return d;
      };
      const kill = (f) => {
        if (f) {
          gl.deleteTexture(f.t);
          gl.deleteFramebuffer(f.f);
        }
      };
      function blit(t) {
        if (t) {
          gl.viewport(0, 0, t.w, t.h);
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
        } else {
          gl.viewport(0, 0, sc.width, sc.height);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      const dims = (s) => {
        const a = W / H;
        return a >= 1 ? [Math.round(s * a), s] : [s, Math.round(s / a)];
      };
      let vel,
        dye,
        dv,
        cv,
        pr,
        asp0 = 0;
      function build() {
        const a = W / H;
        if (vel && Math.abs(a / asp0 - 1) < 0.15) return;
        asp0 = a;
        if (vel) {
          [
            vel.read,
            vel.write,
            dye.read,
            dye.write,
            dv,
            cv,
            pr.read,
            pr.write,
          ].forEach(kill);
        }
        const [sw, sh] = dims(96),
          [dw, dh] = dims(256);
        vel = dbl(sw, sh);
        dye = dbl(dw, dh);
        pr = dbl(sw, sh);
        dv = mk(sw, sh);
        cv = mk(sw, sh);
        for (let i = 0; i < 12; i++) step(0.016, i * 0.016, null);
      }
      function step(dt, tm, pt) {
        const sw = vel.read.w,
          sh = vel.read.h,
          A = W / H;
        if (pt) {
          use(P.splat);
          u2("tx", 1 / sw, 1 / sh);
          ut("uB", vel.read, 0);
          u1("asp", A);
          u1("rad", 0.004);
          u2("pt", pt.x, pt.y);
          u3("col", pt.vx, pt.vy, 0);
          blit(vel.write);
          vel.swap();
        }
        use(P.force);
        u2("tx", 1 / sw, 1 / sh);
        ut("uV", vel.read, 0);
        ut("uD", dye.read, 1);
        u1("dt", dt);
        u1("tm", tm);
        blit(vel.write);
        vel.swap();
        use(P.curl);
        u2("tx", 1 / sw, 1 / sh);
        ut("uV", vel.read, 0);
        blit(cv);
        use(P.vort);
        u2("tx", 1 / sw, 1 / sh);
        ut("uV", vel.read, 0);
        ut("uC", cv, 1);
        u1("cu", 22);
        u1("dt", dt);
        blit(vel.write);
        vel.swap();
        use(P.div);
        u2("tx", 1 / sw, 1 / sh);
        ut("uV", vel.read, 0);
        blit(dv);
        use(P.clear);
        u2("tx", 1 / sw, 1 / sh);
        ut("uX", pr.read, 0);
        u1("k", 0.8);
        blit(pr.write);
        pr.swap();
        use(P.pres);
        u2("tx", 1 / sw, 1 / sh);
        ut("uDv", dv, 1);
        for (let i = 0; i < 10; i++) {
          ut("uP", pr.read, 0);
          blit(pr.write);
          pr.swap();
        }
        use(P.grad);
        u2("tx", 1 / sw, 1 / sh);
        ut("uP", pr.read, 0);
        ut("uV", vel.read, 1);
        blit(vel.write);
        vel.swap();
        use(P.adv);
        u2("tx", 1 / sw, 1 / sh);
        ut("uV", vel.read, 0);
        ut("uS", vel.read, 1);
        u1("dt", dt);
        u1("ds", 0.6);
        blit(vel.write);
        vel.swap();
        ut("uS", dye.read, 1);
        u1("ds", 0.45);
        blit(dye.write);
        dye.swap();
        use(P.emit);
        u2("tx", 1 / dye.read.w, 1 / dye.read.h);
        ut("uS", dye.read, 0);
        u1("asp", A);
        u1("tm", tm);
        u1("dt", dt);
        blit(dye.write);
        dye.swap();
      }
      onResize = build;
      build();
      fluidOn = true;
      function bail() {
        if (!fluidOn) return;
        fluidOn = false;
        onResize = null;
        initFallback();
      }
      sc.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        bail();
      });
      let px = 0,
        py = 0,
        lx = null,
        ly = null,
        moved = false,
        last = performance.now(),
        nf = 0,
        acc = 0;
      addEventListener(
        "pointermove",
        (e) => {
          px = e.clientX / W;
          py = 1 - e.clientY / H;
          if (lx === null) {
            lx = px;
            ly = py;
          }
          moved = true;
        },
        { passive: true },
      );
      function smokeLoop(now) {
        if (!fluidOn) return;
        const raw = (now - last) / 1000 || 0.016;
        last = now;
        nf++;
        if (nf > 8 && nf <= 40) acc += raw;
        if (nf === 40 && acc / 32 > 0.04) {
          bail();
          return;
        }
        const dt = Math.min(0.033, raw);
        let pt = null;
        if (moved) {
          const c = (v) => Math.max(-400, Math.min(400, v));
          pt = {
            x: px,
            y: py,
            vx: c((px - lx) * 5000),
            vy: c((py - ly) * 5000),
          };
          lx = px;
          ly = py;
          moved = false;
        }
        step(dt, now / 1000, pt);
        use(P.show);
        ut("uD", dye.read, 0);
        u1("dk", isDark() ? 1 : 0);
        blit(null);
        requestAnimationFrame(smokeLoop);
      }
      requestAnimationFrame(smokeLoop);
      return true;
    } catch (err) {
      console.error("smoke sim unavailable", err);
      fluidOn = false;
      onResize = null;
      return false;
    }
  }
  function initFallback() {
    if (fallbackOn) return;
    fallbackOn = true;
    sc.style.display = "none";
    const x = sc2.getContext("2d");
    if (!x) return;
    const mk = (init) => ({
      x: Math.random() * W,
      y: init ? H * (0.3 + Math.random() * 0.8) : H + 150,
      vx: 0,
      vy: 0,
      r: 70 + Math.random() * 110,
      a: 0.05 + Math.random() * 0.06,
      ph: Math.random() * 6.3,
      sp: 0.5 + Math.random(),
    });
    const B = [];
    for (let i = 0; i < 60; i++) B.push(mk(true));
    let mx = -9999,
      my = -9999,
      vx = 0,
      vy = 0,
      lx = null,
      ly = null,
      t = 0;
    addEventListener(
      "pointermove",
      (e) => {
        if (lx !== null) {
          vx = vx * 0.4 + (e.clientX - lx) * 0.6;
          vy = vy * 0.4 + (e.clientY - ly) * 0.6;
        }
        lx = e.clientX;
        ly = e.clientY;
        mx = lx;
        my = ly;
      },
      { passive: true },
    );
    function loop2() {
      t += 0.016;
      x.setTransform(Q, 0, 0, Q, 0, 0);
      x.clearRect(0, 0, W, H);
      const dk = isDark(),
        c = dk ? "120,190,150" : "50,88,39";
      for (let i = 0; i < B.length; i++) {
        const b = B[i];
        b.vx += Math.sin(t * b.sp + b.ph + b.y * 0.005) * 0.012;
        b.vy -= 0.018 + 0.01 * Math.sin(t * 0.7 + b.ph);
        const dx = b.x - mx,
          dy = b.y - my,
          d = Math.hypot(dx, dy);
        if (d < 230) {
          const f = Math.pow(1 - d / 230, 2);
          b.vx +=
            vx * f * 0.22 - (dy / (d || 1)) * f * Math.hypot(vx, vy) * 0.04;
          b.vy +=
            vy * f * 0.22 + (dx / (d || 1)) * f * Math.hypot(vx, vy) * 0.04;
        }
        b.vx *= 0.97;
        b.vy *= 0.97;
        b.x += b.vx;
        b.y += b.vy;
        if (b.y < -b.r) {
          B[i] = mk(false);
          continue;
        }
        if (b.x < -b.r) b.x = W + b.r;
        else if (b.x > W + b.r) b.x = -b.r;
        const al =
          b.a *
          (dk ? 1.25 : 0.9) *
          (0.2 + 0.8 * Math.min(1, Math.max(0, b.y / H)));
        const g = x.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
        g.addColorStop(0, "rgba(" + c + "," + al + ")");
        g.addColorStop(1, "rgba(" + c + ",0)");
        x.fillStyle = g;
        x.beginPath();
        x.arc(b.x, b.y, b.r, 0, 6.3);
        x.fill();
      }
      vx *= 0.85;
      vy *= 0.85;
      requestAnimationFrame(loop2);
    }
    loop2();
  }

  /* ---------- Active nav highlight ---------- */
  const links = [...document.querySelectorAll("header nav a")];
  const io = new IntersectionObserver(
    (es) => {
      es.forEach((e) => {
        if (e.isIntersecting) {
          links.forEach((a) =>
            a.classList.toggle(
              "on",
              a.getAttribute("href") === "#" + e.target.id,
            ),
          );
        }
      });
    },
    { rootMargin: "-40% 0px -55% 0px" },
  );
  document.querySelectorAll("main section").forEach((x) => io.observe(x));

  /* ---------- Lanyard ID card (verlet physics) ---------- */
  const rc = $("#rope"),
    rx = rc.getContext("2d"),
    stage = $("#stage"),
    card = $("#card");
  let SW,
    SH,
    S = 1,
    ax = 0,
    L = 42,
    CL = 320;
  const pts = [];
  const N = 7; // 0 anchor,1-4 rope,5 card top,6 card bottom
  function layout() {
    const r = stage.getBoundingClientRect();
    SW = r.width;
    SH = r.height;
    rc.width = SW * dpr;
    rc.height = SH * dpr;
    rx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const mobile = innerWidth <= 820;
    S = mobile ? 0.8 : Math.min(1.3, Math.max(0.9, innerHeight / 680));
    ax = mobile ? SW / 2 : SW * 0.76;
    L = 42 * S;
    CL = 360 * S;
    const top = mobile ? 20 : -10;
    for (let i = 0; i < N; i++) {
      const y = top + (i < 6 ? i * L : 5 * L + CL);
      const x = ax + (i === 6 ? 18 : 0);
      pts[i] = { x: x, y: y, px: x, py: y };
    }
  }
  layout();
  addEventListener("resize", () => {
    size();
    layout();
  });
  let drag = false,
    off = { x: 0, y: 0 },
    tgt = { x: 0, y: 0 };
  function local(e) {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  card.addEventListener("pointerdown", (e) => {
    drag = true;
    card.classList.add("drag");
    card.setPointerCapture(e.pointerId);
    const p = local(e);
    off = { x: p.x - pts[5].x, y: p.y - pts[5].y };
    tgt = p;
    e.preventDefault();
  });
  card.addEventListener("pointermove", (e) => {
    if (drag) tgt = local(e);
  });
  const up = () => {
    drag = false;
    card.classList.remove("drag");
  };
  card.addEventListener("pointerup", up);
  card.addEventListener("pointercancel", up);
  function dist(a, b, d) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      l = Math.hypot(dx, dy) || 1,
      k = (l - d) / l;
    return { dx: dx * k, dy: dy * k };
  }
  function step() {
    for (let i = 1; i < N; i++) {
      const p = pts[i];
      const vx = (p.x - p.px) * 0.992,
        vy = (p.y - p.py) * 0.992;
      p.px = p.x;
      p.py = p.y;
      p.x += vx;
      p.y += vy + 0.55;
    }
    if (drag) {
      const p = pts[5];
      p.x += (tgt.x - off.x - p.x) * 0.5;
      p.y += (tgt.y - off.y - p.y) * 0.5;
    }
    for (let it = 0; it < 14; it++) {
      pts[0].x = ax;
      pts[0].y = innerWidth <= 820 ? 20 : -10;
      for (let i = 0; i < 5; i++) {
        const a = pts[i],
          b = pts[i + 1],
          c = dist(a, b, L),
          k = 0.03;
        if (i === 0) {
          b.x -= c.dx * k;
          b.y -= c.dy * k;
        } else {
          a.x += (c.dx * k) / 2;
          a.y += (c.dy * k) / 2;
          b.x -= (c.dx * k) / 2;
          b.y -= (c.dy * k) / 2;
        }
      }
      {
        const a = pts[5],
          b = pts[6],
          c = dist(a, b, CL);
        a.x += c.dx * 0.35;
        a.y += c.dy * 0.35;
        b.x -= c.dx * 0.65;
        b.y -= c.dy * 0.65;
      }
    }
    {
      const a = pts[5],
        b = pts[6];
      let ang = Math.atan2(-(b.x - a.x), b.y - a.y);
      const lim = 1.1;
      if (Math.abs(ang) > lim) {
        ang = Math.sign(ang) * lim;
        b.x = a.x - Math.sin(ang) * CL;
        b.y = a.y + Math.cos(ang) * CL;
        b.px += (b.x - b.px) * 0.7;
        b.py += (b.y - b.py) * 0.7;
      }
    }
  }
  function draw() {
    rx.clearRect(0, 0, SW, SH);
    rx.lineCap = "round";
    rx.lineJoin = "round";
    let len = 0;
    for (let i = 0; i < 5; i++)
      len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    const th = Math.min(1, Math.max(0.55, Math.pow((5 * L) / len, 0.8)));
    const w = 26 * S * th;
    const trace = () => {
      rx.beginPath();
      rx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i <= 5; i++) rx.lineTo(pts[i].x, pts[i].y);
    };
    // soft shadow + dark fabric edge
    rx.save();
    rx.shadowColor = "rgba(0,0,0,.38)";
    rx.shadowBlur = 10 * S;
    rx.shadowOffsetY = 5 * S;
    trace();
    rx.strokeStyle = "#13260f";
    rx.lineWidth = w;
    rx.stroke();
    rx.restore();
    // woven polyester body
    trace();
    rx.strokeStyle = "#2f5a26";
    rx.lineWidth = w - 3 * S * th;
    rx.stroke();
    rx.setLineDash([1.1 * S, 2 * S]);
    rx.strokeStyle = "rgba(255,255,255,.07)";
    rx.lineWidth = w - 7 * S * th;
    rx.stroke();
    rx.setLineDash([]);
    // soft highlight down the centre
    trace();
    rx.strokeStyle = "rgba(255,255,255,.045)";
    rx.lineWidth = w * 0.28;
    rx.stroke();
    // printed lettering along the strap
    rx.save();
    if ("letterSpacing" in rx) rx.letterSpacing = 1.6 * S + "px";
    rx.font = "700 " + 7 * S * th + 'px "Segoe UI",system-ui,sans-serif';
    rx.textAlign = "center";
    rx.textBaseline = "middle";
    rx.fillStyle = "rgba(235,245,235,.55)";
    for (let i = 1; i < 5; i++) {
      const p = pts[i],
        q = pts[i + 1];
      rx.save();
      rx.translate((p.x + q.x) / 2, (p.y + q.y) / 2);
      rx.rotate(Math.atan2(q.y - p.y, q.x - p.x));
      rx.fillText(i % 2 ? "ZYRUS" : "PONCE", 0, 0);
      rx.restore();
    }
    rx.restore();
    const a = pts[5],
      b = pts[6],
      ang = Math.atan2(-(b.x - a.x), b.y - a.y);
    card.style.setProperty("--sh", (ang * 260).toFixed(1));
    card.style.transform =
      "translate(" +
      (a.x - 125) +
      "px," +
      a.y +
      "px) rotate(" +
      ang +
      "rad) scale(" +
      S +
      ")";
  }
  let kick = 0;
  function loop() {
    step();
    draw();
    requestAnimationFrame(loop);
  }
  const words = {
    about: "ABOUT",
    projects: "WORK",
    certs: "CERTS",
    contact: "HELLO",
  };
  const par = [];
  document.querySelectorAll("main section").forEach((sec, i) => {
    const inner = document.createElement("div");
    inner.className = "inner";
    while (sec.firstChild) inner.appendChild(sec.firstChild);
    const orb = document.createElement("div");
    orb.className = "orb";
    orb.style.top = i % 2 ? "-8vmax" : "30%";
    orb.style[i % 2 ? "left" : "right"] = "-14vmax";
    sec.append(orb);
    par.push({ el: orb, sec, k: -0.3 });
    if (words[sec.id]) {
      const w = document.createElement("div");
      w.className = "bgw";
      w.textContent = words[sec.id];
      w.setAttribute("aria-hidden", "true");
      sec.append(w);
      par.push({ el: w, sec, k: 0.4 });
    }
    sec.append(inner);
    par.push({ el: inner, sec, k: 0.07 });
  });
  par.forEach((p) => {
    p.c = 0;
    p.t = 0;
    p.oc = 1;
    p.ot = 1;
    p.fade = p.el.classList.contains("inner");
  });
  let sT = 0,
    sC = 0,
    running = false;
  function calc() {
    const vh = innerHeight;
    sT = Math.min(scrollY, vh * 1.3) * 0.3;
    for (const p of par) {
      const r = p.sec.getBoundingClientRect(),
        d = r.top + r.height / 2 - vh / 2;
      p.t = d * p.k;
      if (p.fade)
        p.ot = 1 - Math.min(0.85, Math.max(0, (Math.abs(d) / vh - 0.45) * 1.4));
    }
  }
  function tick() {
    let busy = false;
    sC += (sT - sC) * 0.14;
    if (Math.abs(sT - sC) > 0.05) busy = true;
    stage.style.transform = "translate3d(0," + sC.toFixed(1) + "px,0)";
    for (const p of par) {
      p.c += (p.t - p.c) * 0.14;
      if (Math.abs(p.t - p.c) > 0.05) busy = true;
      p.el.style.transform = "translate3d(0," + p.c.toFixed(1) + "px,0)";
      if (p.fade) {
        p.oc += (p.ot - p.oc) * 0.14;
        if (Math.abs(p.ot - p.oc) > 0.003) busy = true;
        p.el.style.opacity = p.oc.toFixed(3);
      }
    }
    if (busy) requestAnimationFrame(tick);
    else running = false;
  }
  function pkick() {
    calc();
    if (!running) {
      running = true;
      requestAnimationFrame(tick);
    }
  }
  addEventListener("scroll", pkick, { passive: true });
  addEventListener("resize", pkick);
  calc();
  par.forEach((p) => {
    p.c = p.t;
    p.oc = p.ot;
  });
  sC = sT;
  pkick();
  const plan = {
    hero: ".tag,h1,p,.btns",
    about: ".tag,h2,p,.acard",
    projects: ".tag,h2,.item",
    certs: ".tag,h2,p,.cert,.btns",
    contact: ".tag,h2,p,.ct,footer",
  };
  const rio = new IntersectionObserver(
    (es) => {
      es.forEach((e) => {
        if (!e.isIntersecting) return;
        const el = e.target;
        rio.unobserve(el);
        el.classList.add("in");
        setTimeout(
          () => el.classList.remove("rv", "in"),
          1000 + (+el.style.getPropertyValue("--i") || 0) * 90,
        );
      });
    },
    { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
  );
  Object.keys(plan).forEach((id) => {
    const sec = document.getElementById(id);
    if (!sec) return;
    sec.querySelectorAll(plan[id]).forEach((el, i) => {
      el.style.setProperty("--i", Math.min(i, 6));
      el.classList.add("rv");
      rio.observe(el);
    });
  });
  const lb = $("#lb"),
    lbi = lb.querySelector("img");
  document.querySelectorAll(".cert").forEach((c) =>
    c.addEventListener("click", () => {
      const im = c.querySelector("img");
      lbi.src = im.src;
      lbi.alt = im.alt;
      lb.classList.add("on");
    }),
  );
  lb.addEventListener("click", () => lb.classList.remove("on"));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") lb.classList.remove("on");
  });
  loop();
  setTimeout(() => {
    if (!initFluid()) initFallback();
  }, 120);
})();

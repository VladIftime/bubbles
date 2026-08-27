/*!
 * bubbles.js — WebGL soap-bubble screensaver
 * Copyright (c) 2026 Vlad Iftime. MIT licensed.
 *
 * Physically-based soap bubbles, implementing the thin-film light
 * interference method from:
 *
 *   Kei Iwasaki, Keichi Matsuzawa, Tomoyuki Nishita.
 *   "Real-Time Rendering of Soap Bubbles Taking into Account Light
 *   Interference." Computer Graphics International 2004 (CGI 2004),
 *   pp. 344-348. https://dblp.org/rec/conf/cgi/IwasakiMN04
 *
 * Single file, zero dependencies, WebGL 1.0.
 *
 * Usage:
 *   <canvas id="bubbles-overlay"></canvas>
 *   <script src="bubbles.js"></script>
 *   <script>
 *     Bubbles.init({ canvas: '#bubbles-overlay', autoIdle: false });
 *     Bubbles.show();
 *   </script>
 *
 * Full API:
 *   Bubbles.init(options)   — create/start an instance. Returns it, or null
 *                             if WebGL is unavailable or prefers-reduced-motion
 *                             is set. Options:
 *                               canvas     selector string or element
 *                                          (default: '#bubbles-overlay')
 *                               idleDelay  ms of inactivity before auto-show
 *                                          (default: 4300)
 *                               autoIdle   start the idle cycle on init
 *                                          (default: false)
 *   Bubbles.show()          — show + start the render loop
 *   Bubbles.hide()          — hide + stop the render loop instantly
 *   Bubbles.destroy()       — stop and detach everything
 *
 *   instance.startIdleCycle() — arm the idle timer (used by autoIdle)
 *
 * Events (dispatched on document):
 *   bubbles-show            — bubbles became visible
 *   bubbles-hide            — bubbles were hidden
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Bubbles = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const BUOYANCY = 40;
  const GRAVITY = 40;
  var MAX_SPEED = 202;
  const BOUNCE_DAMPING = 0.6;
  const COLLISION_ELASTICITY = 0.8;
  var MIN_BUBBLES = 40;
  var BUBBLE_RADIUS = 75;
  var TURB_OCTAVES = 3;
  const MIN_LIFETIME = 12;
  const MAX_LIFETIME = 30;
  const IDLE_DELAY_DEFAULT = 4300;
  var SHOW_SHADOWS = 1;
  var TURB_FORCE = 120;
  const RESOLUTION_SCALE = 0.75;
  var SPAWN_SPEED_MIN = 140;
  var SPAWN_SPEED_MAX = 340;

  var isMobile = (typeof window !== 'undefined')
    && ((window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || window.innerWidth <= 768);

  if (isMobile) {
    MIN_BUBBLES = 20;
    BUBBLE_RADIUS = 45;
    TURB_OCTAVES = 2;
    SHOW_SHADOWS = 0;
    MAX_SPEED = 110;
    TURB_FORCE = 55;
    SPAWN_SPEED_MIN = 50;
    SPAWN_SPEED_MAX = 120;
  }

  var TURB_NORM = (1 - Math.pow(0.5, TURB_OCTAVES)) * 2;
  const TURB_SPEED = 0.4;
  const SHADOW_OFFSET_X = 6;
  const SHADOW_OFFSET_Y = 6;

  var VS_SOURCE = [
    'precision highp float;',
    'attribute vec2 a_position;',
    'uniform vec2 u_center;',
    'uniform vec2 u_resolution;',
    'uniform float u_radius;',
    'uniform float u_rotation;',
    'uniform float u_wobble;',
    'varying vec2 v_texCoord;',
    'void main() {',
    '  float r = u_radius * (1.0 + u_wobble);',
    '  vec2 pos = a_position * r;',
    '  float c = cos(u_rotation);',
    '  float s = sin(u_rotation);',
    '  vec2 rot = vec2(pos.x*c - pos.y*s, pos.x*s + pos.y*c);',
    '  vec2 screen = u_center + rot;',
    '  vec2 clip = (screen / u_resolution) * 2.0 - 1.0;',
    '  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);',
    '  v_texCoord = a_position * 0.5 + 0.5;',
    '}',
  ].join('\n');

  var FS_BUBBLE_SOURCE = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    '  precision highp float;',
    '#else',
    '  precision mediump float;',
    '#endif',
    'varying vec2 v_texCoord;',
    'uniform float u_opacity;',
    'uniform float u_shadow;',
    'uniform float u_pass;',
    'uniform float u_time;',
    'uniform float u_seed;',
    'uniform float u_filmThickness;',
    'uniform sampler2D u_reflectivity;',
    '',
    'float hash(vec2 p) {',
    '  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);',
    '}',
    '',
    'float noise(vec2 p) {',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  return mix(',
    '    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),',
    '    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),',
    '    f.y',
    '  );',
    '}',
    '',
    'float fbm(vec2 p) {',
    '  return noise(p) * 0.6',
    '    + noise(p * 2.0) * 0.3;',
    '}',
    '',
    'void main() {',
    '  vec2 local = v_texCoord * 2.0 - 1.0;',
    '  float dist = length(local);',
    '  float edge = 1.0 - smoothstep(0.96, 1.0, dist);',
    '  if (edge < 0.001) discard;',
    '',
    '  if (u_shadow > 0.5) {',
    '    float a = (1.0 - smoothstep(0.55, 1.0, dist)) * u_opacity * 0.28;',
    '    gl_FragColor = vec4(0.04, 0.04, 0.04, 1.0) * a;',
    '    return;',
    '  }',
    '',
    '  float z = sqrt(max(0.0, 1.0 - dist * dist));',
    '  vec3 N = normalize(vec3(local, z));',
    '',
    '  vec3 up = abs(N.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0);',
    '  vec3 tangent = normalize(cross(up, N));',
    '  vec3 bitangent = cross(N, tangent);',
    '',
    '  vec2 bumpUV = vec2(atan(N.x, N.z) * 0.159154943 + 0.5, acos(clamp(N.y, -1.0, 1.0)) * 0.318309886);',
    '',
    '  float t = u_time * 0.12 + u_seed;',
    '  float eps = 0.004;',
    '  float h0 = fbm(bumpUV * 6.0 + vec2(t, 0.0));',
    '  float hx = fbm((bumpUV + vec2(eps, 0.0)) * 6.0 + vec2(t, 0.0));',
    '  float hy = fbm((bumpUV + vec2(0.0, eps)) * 6.0 + vec2(t, 0.0));',
    '  float bumpStr = 7.0;',
    '  vec3 bumpN = normalize(vec3((h0 - hx) * bumpStr, (h0 - hy) * bumpStr, 1.0));',
    '',
    '  vec3 Np = normalize(N + tangent * bumpN.x * 0.4 + bitangent * bumpN.y * 0.4);',
    '',
    '  vec3 V = vec3(0.0, 0.0, 1.0);',
    '  float cosTheta = abs(dot(Np, V));',
    '',
    '  vec4 R = texture2D(u_reflectivity, vec2(u_filmThickness, cosTheta));',
    '',
    '  if (u_pass < 0.5) {',
    '    gl_FragColor = vec4(R.rgb, 0.0);',
    '    return;',
    '  }',
    '',
    '  vec3 L = normalize(vec3(-0.2, 0.45, 0.85));',
    '  vec3 H = normalize(L + V);',
    '  float spec = pow(max(0.0, dot(Np, H)), 800.0) * 1.5;',
    '',
    '  vec3 color = R.rgb * 0.8 + vec3(spec);',
    '',
    '  float alpha = 0.25 * u_opacity * edge;',
    '',
    '  gl_FragColor = vec4(color, alpha);',
    '}',
  ].join('\n');

  var VS_BLIT_SOURCE = [
    'precision highp float;',
    'attribute vec2 a_position;',
    'varying vec2 v_texCoord;',
    'void main() {',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '  v_texCoord = a_position * 0.5 + 0.5;',
    '}',
  ].join('\n');

  var FS_BLIT_SOURCE = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    '  precision highp float;',
    '#else',
    '  precision mediump float;',
    '#endif',
    'varying vec2 v_texCoord;',
    'uniform sampler2D u_fbo;',
    'void main() {',
    '  vec4 c = texture2D(u_fbo, v_texCoord);',
    '  gl_FragColor = vec4(c.rgb * c.a, c.a);',
    '}',
  ].join('\n');

  function hash2D(x, y) {
    var n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }

  function smooth2D(x, y) {
    var ix = Math.floor(x), iy = Math.floor(y);
    var fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    var n00 = hash2D(ix, iy);
    var n10 = hash2D(ix + 1, iy);
    var n01 = hash2D(ix, iy + 1);
    var n11 = hash2D(ix + 1, iy + 1);
    return (n00*(1-fx) + n10*fx)*(1-fy) + (n01*(1-fx) + n11*fx)*fy;
  }

  function fbm(x, y, octaves) {
    var v = 0, a = 1, f = 1, i;
    for (i = 0; i < octaves; i++) {
      v += smooth2D(x * f, y * f) * a;
      a *= 0.5;
      f *= 2;
    }
    return v;
  }

  function wavelengthToRGB(wl) {
    var r, g, b;
    if (wl >= 380 && wl < 440) {
      r = -(wl - 440) / (440 - 380); g = 0; b = 1;
    } else if (wl >= 440 && wl < 490) {
      r = 0; g = (wl - 440) / (490 - 440); b = 1;
    } else if (wl >= 490 && wl < 510) {
      r = 0; g = 1; b = -(wl - 510) / (510 - 490);
    } else if (wl >= 510 && wl < 580) {
      r = (wl - 510) / (580 - 510); g = 1; b = 0;
    } else if (wl >= 580 && wl < 645) {
      r = 1; g = -(wl - 645) / (645 - 580); b = 0;
    } else if (wl >= 645 && wl <= 780) {
      r = 1; g = 0; b = 0;
    } else {
      r = 0; g = 0; b = 0;
    }
    var factor;
    if (wl >= 380 && wl < 420) {
      factor = 0.3 + 0.7 * (wl - 380) / (420 - 380);
    } else if (wl >= 420 && wl <= 700) {
      factor = 1;
    } else if (wl > 700 && wl <= 780) {
      factor = 0.3 + 0.7 * (780 - wl) / (780 - 700);
    } else {
      factor = 0;
    }
    return [r * factor, g * factor, b * factor];
  }

  function createReflectivityTexture(gl) {
    var size = 256;
    var temp = new Float32Array(size * size * 3);
    var n = 1.33;
    var dMin = 150;
    var dMax = 1200;
    var wlMin = 380;
    var wlMax = 780;
    var wlStep = 10;
    var wlSamples = Math.floor((wlMax - wlMin) / wlStep) + 1;
    var globalMax = 0;

    for (var ty = 0; ty < size; ty++) {
      var cosTheta = (ty + 0.5) / size;
      var sinThetaSq = 1 - cosTheta * cosTheta;
      var sinThetaTSq = sinThetaSq / (n * n);
      var cosThetaT = Math.sqrt(Math.max(0, 1 - sinThetaTSq));

      var rPerp = (cosTheta - n * cosThetaT) / (cosTheta + n * cosThetaT);
      var RP_amp = rPerp * rPerp;

      var rPar = (n * cosTheta - cosThetaT) / (n * cosTheta + cosThetaT);
      var RS_amp = rPar * rPar;

      for (var tx = 0; tx < size; tx++) {
        var d = dMin + (tx / (size - 1)) * (dMax - dMin);
        var rgb = [0, 0, 0];

        for (var wi = 0; wi < wlSamples; wi++) {
          var wl = wlMin + wi * wlStep;
          var delta = (4 * Math.PI / wl) * n * d * cosThetaT;
          var sinHalf = Math.sin(delta * 0.5);
          var sinHalfSq = sinHalf * sinHalf;

          var oneMinRP = 1 - RP_amp;
          var RP = (4 * RP_amp * sinHalfSq) / (oneMinRP * oneMinRP + 4 * RP_amp * sinHalfSq);

          var oneMinRS = 1 - RS_amp;
          var RS = (4 * RS_amp * sinHalfSq) / (oneMinRS * oneMinRS + 4 * RS_amp * sinHalfSq);

          var R_total = (RP + RS) * 0.5;

          var col = wavelengthToRGB(wl);
          rgb[0] += col[0] * R_total;
          rgb[1] += col[1] * R_total;
          rgb[2] += col[2] * R_total;
        }

        var idx3 = (ty * size + tx) * 3;
        temp[idx3]     = rgb[0];
        temp[idx3 + 1] = rgb[1];
        temp[idx3 + 2] = rgb[2];
        if (rgb[0] > globalMax) globalMax = rgb[0];
        if (rgb[1] > globalMax) globalMax = rgb[1];
        if (rgb[2] > globalMax) globalMax = rgb[2];
      }
    }

    var globalScale = globalMax > 0.0001 ? (2.5 / globalMax) : 1.0;

    var data = new Uint8Array(size * size * 4);
    for (var i = 0; i < size * size; i++) {
      var idx4 = i * 4;
      var idx3 = i * 3;
      data[idx4]     = Math.min(255, Math.round(temp[idx3]     * globalScale * 255));
      data[idx4 + 1] = Math.min(255, Math.round(temp[idx3 + 1] * globalScale * 255));
      data[idx4 + 2] = Math.min(255, Math.round(temp[idx3 + 2] * globalScale * 255));
      data[idx4 + 3] = 255;
    }

    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    return tex;
  }

  function compileShader(gl, type, source) {
    var s = gl.createShader(type);
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn('bubbles shader:', gl.getShaderInfoLog(s));
      gl.deleteShader(s);
      return null;
    }
    return s;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    var vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
    var fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) return null;
    var p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.warn('bubbles link:', gl.getProgramInfoLog(p));
      gl.deleteProgram(p);
      return null;
    }
    return p;
  }

  function createFramebuffer(gl, width, height) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    var status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      console.warn('bubbles: FBO incomplete, status=' + status);
      return null;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    return { framebuffer: fb, texture: tex, width: width, height: height };
  }

  function Bubble(width, height) {
    this.radius = BUBBLE_RADIUS;
    this.opacity = 0;
    this.lifetime = 0;
    this.maxLifetime = MIN_LIFETIME + Math.random() * (MAX_LIFETIME - MIN_LIFETIME);
    this.rotation = Math.random() * Math.PI * 2;
    this.rotationSpeed = (Math.random() - 0.5) * 0.6;
    this.wobbleSeed = Math.random();
    this.wobbleFreq = 1 + Math.random() * 2;
    this.wobbleAmp = 0.02 + Math.random() * 0.06;
    this.wobblePhase = 0;
    this.canCollide = false;
    this.spawned = false;
    this.flowSeedX = (Math.random() - 0.5) * 400;
    this.flowSeedY = (Math.random() - 0.5) * 400;
    this.filmThickness = 0.05 + Math.random() * 0.9;

    this.x = BUBBLE_RADIUS + Math.random() * (width - BUBBLE_RADIUS * 2);
    this.y = BUBBLE_RADIUS + Math.random() * (height - BUBBLE_RADIUS * 2);

    var angle = Math.random() * Math.PI * 2;
    var speed = SPAWN_SPEED_MIN + Math.random() * (SPAWN_SPEED_MAX - SPAWN_SPEED_MIN);
    this.vx = Math.cos(angle) * speed;
    this.vy = Math.sin(angle) * speed;
  }

  Bubble.prototype.update = function (dt, width, height) {
    this.lifetime += dt;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.rotation += this.rotationSpeed * dt;
    this.wobblePhase = this.lifetime * this.wobbleFreq + this.wobbleSeed * 6.2832;

    this.filmThickness += (Math.random() - 0.5) * 0.03 * dt;
    this.filmThickness = Math.max(0.05, Math.min(0.95, this.filmThickness));

    if (this.lifetime < this.maxLifetime * 0.2) {
      this.opacity = this.lifetime / (this.maxLifetime * 0.2);
    } else if (this.lifetime < this.maxLifetime * 0.7) {
      this.opacity = 1.0;
    } else {
      var fade = (this.lifetime - this.maxLifetime * 0.7) / (this.maxLifetime * 0.3);
      this.opacity = 1.0 - fade;
      this.vx *= 0.995;
      this.vy *= 0.995;
    }

    var halfW = this.radius;
    if (this.x - halfW < 0) { this.x = halfW; this.vx = Math.abs(this.vx) * BOUNCE_DAMPING; }
    if (this.x + halfW > width) { this.x = width - halfW; this.vx = -Math.abs(this.vx) * BOUNCE_DAMPING; }
    if (this.y - halfW < 0) { this.y = halfW; this.vy = Math.abs(this.vy) * BOUNCE_DAMPING; }
    if (this.y + halfW > height) { this.y = height - halfW; this.vy = -Math.abs(this.vy) * BOUNCE_DAMPING; }

    return this.y < -this.radius * 2 || this.y > height + this.radius * 2 || this.lifetime >= this.maxLifetime;
  };

  function BubbleManager(width, height) {
    this.width = width;
    this.height = height;
    this.bubbles = [];
    this.spawnTimer = 0;
    this.spawnDelay = 0.1;
  }

  BubbleManager.prototype.update = function (dt) {
    var i, j, a, b, dx, dy, dist, minDist, nx, ny, overlap, vi, vj, sw;

    for (i = this.bubbles.length - 1; i >= 0; i--) {
      if (this.bubbles[i].update(dt, this.width, this.height)) {
        this.bubbles.splice(i, 1);
      }
    }

    for (i = 0; i < this.bubbles.length; i++) {
      a = this.bubbles[i];
      for (j = i + 1; j < this.bubbles.length; j++) {
        b = this.bubbles[j];
        if (!a.canCollide || !b.canCollide) continue;
        dx = b.x - a.x;
        dy = b.y - a.y;
        dist = Math.sqrt(dx * dx + dy * dy);
        minDist = a.radius + b.radius;
        if (dist < minDist && dist > 0.001) {
          nx = dx / dist;
          ny = dy / dist;
          overlap = minDist - dist;
          a.x -= nx * overlap * 0.5;
          a.y -= ny * overlap * 0.5;
          b.x += nx * overlap * 0.5;
          b.y += ny * overlap * 0.5;
          vi = a.vx * nx + a.vy * ny;
          vj = b.vx * nx + b.vy * ny;
          sw = (vi - vj) * 0.5 * COLLISION_ELASTICITY;
          a.vx -= nx * sw;
          a.vy -= ny * sw;
          b.vx += nx * sw;
          b.vy += ny * sw;
        }
      }
    }

    var time = performance.now() * 0.001 * TURB_SPEED;

    for (i = 0; i < this.bubbles.length; i++) {
      a = this.bubbles[i];

      a.vx *= 0.9995;
      a.vy *= 0.9995;

      var ns = 0.008;
      a.vx += (fbm(a.x * ns + a.flowSeedX * 0.03, (a.y + time * 120) * ns + a.flowSeedY * 0.03, TURB_OCTAVES) / TURB_NORM * 2.0 - 1.0) * TURB_FORCE * dt;
      a.vy += (fbm((a.x + 200) * ns + a.flowSeedX * 0.025, a.y * ns + a.flowSeedY * 0.025, TURB_OCTAVES) / TURB_NORM * 2.0 - 1.0) * TURB_FORCE * dt;
      a.vx += a.flowSeedX * 0.02 * dt;
      a.vy += a.flowSeedY * 0.015 * dt;
      a.vy -= BUOYANCY * dt;
      a.vy += GRAVITY * dt;

      var speed = Math.sqrt(a.vx * a.vx + a.vy * a.vy);
      if (speed > MAX_SPEED) {
        a.vx = (a.vx / speed) * MAX_SPEED;
        a.vy = (a.vy / speed) * MAX_SPEED;
      }

      if (!a.canCollide) {
        var free = true;
        for (j = 0; j < this.bubbles.length; j++) {
          if (i === j) continue;
          b = this.bubbles[j];
          dx = b.x - a.x;
          dy = b.y - a.y;
          if (Math.sqrt(dx * dx + dy * dy) < a.radius + b.radius) {
            free = false;
            break;
          }
        }
        if (free) a.canCollide = true;
      }
    }

    this.spawnTimer += dt;
    if (this.bubbles.length < MIN_BUBBLES && this.spawnTimer >= this.spawnDelay) {
      this.bubbles.push(new Bubble(this.width, this.height));
      this.spawnTimer = 0;
      this.spawnDelay = 0.15 + Math.random() * 0.3;
    }
  };

  BubbleManager.prototype.resize = function (width, height) {
    this.width = width;
    this.height = height;
  };

  function createInstance(options) {
    options = options || {};

    var canvas = options.canvas;
    if (typeof canvas === 'string') canvas = document.querySelector(canvas);
    if (!canvas || !canvas.getContext) return null;

    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;

    var gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true });
    if (!gl) {
      gl = canvas.getContext('experimental-webgl', { alpha: true, premultipliedAlpha: true });
      if (!gl) return null;
    }

    var bubbleProg = createProgram(gl, VS_SOURCE, FS_BUBBLE_SOURCE);
    var blitProg = createProgram(gl, VS_BLIT_SOURCE, FS_BLIT_SOURCE);
    if (!bubbleProg || !blitProg) return null;

    var aPos_bubble = gl.getAttribLocation(bubbleProg, 'a_position');
    var uCenter_b = gl.getUniformLocation(bubbleProg, 'u_center');
    var uResolution_b = gl.getUniformLocation(bubbleProg, 'u_resolution');
    var uRadius_b = gl.getUniformLocation(bubbleProg, 'u_radius');
    var uRotation_b = gl.getUniformLocation(bubbleProg, 'u_rotation');
    var uWobble_b = gl.getUniformLocation(bubbleProg, 'u_wobble');
    var uOpac_b = gl.getUniformLocation(bubbleProg, 'u_opacity');
    var uShadow_b = gl.getUniformLocation(bubbleProg, 'u_shadow');
    var uPass_b = gl.getUniformLocation(bubbleProg, 'u_pass');
    var uTime_b = gl.getUniformLocation(bubbleProg, 'u_time');
    var uSeed_b = gl.getUniformLocation(bubbleProg, 'u_seed');
    var uFilmThickness_b = gl.getUniformLocation(bubbleProg, 'u_filmThickness');
    var uReflectivity_b = gl.getUniformLocation(bubbleProg, 'u_reflectivity');

    var aPos_blit = gl.getAttribLocation(blitProg, 'a_position');
    var uFBO_blit = gl.getUniformLocation(blitProg, 'u_fbo');

    var vertices = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    var vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

    var screenW = window.innerWidth;
    var screenH = window.innerHeight;
    var fboW = Math.max(1, Math.round(screenW * RESOLUTION_SCALE));
    var fboH = Math.max(1, Math.round(screenH * RESOLUTION_SCALE));
    canvas.width = fboW;
    canvas.height = fboH;
    canvas.style.width = screenW + 'px';
    canvas.style.height = screenH + 'px';

    var fbo = createFramebuffer(gl, fboW, fboH);
    if (!fbo) {
      console.warn('bubbles: failed to create FBO');
      return null;
    }
    var reflectivityTex = createReflectivityTexture(gl);
    var manager = new BubbleManager(screenW, screenH);
    var lastTime = performance.now();
    var startTime = performance.now() * 0.001;

    function setupVertexAttrib(prog, aPos) {
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    }

    function renderBubbles(prog, uniforms, bubbles, elapsed, pass) {
      gl.useProgram(prog);
      gl.uniform1f(uniforms.uPass, pass);
      gl.uniform2f(uniforms.uResolution, screenW, screenH);
      gl.uniform1f(uniforms.uRadius, BUBBLE_RADIUS);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, reflectivityTex);
      gl.uniform1i(uniforms.uReflectivity, 0);

      for (var i = 0; i < bubbles.length; i++) {
        var b = bubbles[i];
        if (b.opacity < 0.001) continue;

        var wobble = Math.sin(b.wobblePhase) * b.wobbleAmp;

        gl.uniform1f(uniforms.uTime, elapsed);
        gl.uniform1f(uniforms.uSeed, b.wobbleSeed);
        gl.uniform1f(uniforms.uFilmThickness, b.filmThickness);

        if (SHOW_SHADOWS) {
          gl.uniform1f(uniforms.uShadow, 1.0);
          gl.uniform2f(uniforms.uCenter, b.x + SHADOW_OFFSET_X, b.y + SHADOW_OFFSET_Y);
          gl.uniform1f(uniforms.uRotation, b.rotation);
          gl.uniform1f(uniforms.uOpac, b.opacity);
          gl.uniform1f(uniforms.uWobble, wobble);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        gl.uniform1f(uniforms.uShadow, 0.0);
        gl.uniform2f(uniforms.uCenter, b.x, b.y);
        gl.uniform1f(uniforms.uRotation, b.rotation);
        gl.uniform1f(uniforms.uOpac, b.opacity);
        gl.uniform1f(uniforms.uWobble, wobble);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }

    function resize() {
      screenW = window.innerWidth;
      screenH = window.innerHeight;
      fboW = Math.max(1, Math.round(screenW * RESOLUTION_SCALE));
      fboH = Math.max(1, Math.round(screenH * RESOLUTION_SCALE));
      canvas.width = fboW;
      canvas.height = fboH;
      canvas.style.width = screenW + 'px';
      canvas.style.height = screenH + 'px';

      var newFbo = createFramebuffer(gl, fboW, fboH);
      if (newFbo) {
        gl.deleteTexture(fbo.texture);
        gl.deleteFramebuffer(fbo.framebuffer);
        fbo = newFbo;
      }
      manager.resize(screenW, screenH);
      gl.viewport(0, 0, fboW, fboH);
    }

    var rafId = null;
    var running = false;

    function frame(now) {
      if (!running) return;
      rafId = requestAnimationFrame(frame);
      var dt = (now - lastTime) / 1000;
      lastTime = now;
      if (dt <= 0 || dt > 0.1) dt = 0.016;

      manager.update(dt);
      var elapsed = performance.now() * 0.001 - startTime;
      var bubbles = manager.bubbles;

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.framebuffer);
      gl.viewport(0, 0, fboW, fboH);
      gl.clearColor(0.76, 0.84, 0.95, 0.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      setupVertexAttrib(bubbleProg, aPos_bubble);

      gl.enable(gl.BLEND);

      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_COLOR);
      gl.colorMask(true, true, true, false);
      renderBubbles(bubbleProg, bubbleUniforms, bubbles, elapsed, 0);

      gl.blendFunc(gl.ONE, gl.ONE);
      gl.colorMask(true, true, true, true);
      renderBubbles(bubbleProg, bubbleUniforms, bubbles, elapsed, 1);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(blitProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(aPos_blit);
      gl.vertexAttribPointer(aPos_blit, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fbo.texture);
      gl.uniform1i(uFBO_blit, 0);

      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.disable(gl.BLEND);
    }

    function startLoop() {
      if (running) return;
      running = true;
      lastTime = performance.now();
      rafId = requestAnimationFrame(frame);
    }

    function stopLoop() {
      running = false;
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    }

    var idleTimer = null;
    var idleCycleActive = false;
    var visible = false;
    var idleDelay = options.idleDelay || IDLE_DELAY_DEFAULT;
    var destroyed = false;

    function show() {
      if (destroyed || visible) return;
      visible = true;
      canvas.style.opacity = '1';
      startLoop();
      document.dispatchEvent(new CustomEvent('bubbles-show'));
    }

    function hide() {
      if (destroyed) return;
      if (visible) {
        visible = false;
        canvas.style.opacity = '0';
        stopLoop(); // kill the animation instantly; CSS fades the frozen frame
        document.dispatchEvent(new CustomEvent('bubbles-hide'));
      }
      clearTimeout(idleTimer);
      if (idleCycleActive) {
        idleTimer = setTimeout(show, idleDelay);
      }
    }

    function startIdleCycle() {
      if (destroyed || idleCycleActive) return;
      idleCycleActive = true;
      idleTimer = setTimeout(show, idleDelay);
    }

    function onActivity() { hide(); }

    function onVisibility() {
      if (document.hidden) {
        stopLoop();
      } else if (visible) {
        startLoop();
      }
    }

    window.addEventListener('resize', resize);
    document.addEventListener('mousemove', onActivity);
    document.addEventListener('keydown', onActivity);
    document.addEventListener('scroll', onActivity, { passive: true, capture: true });
    document.addEventListener('wheel', onActivity, { passive: true });
    document.addEventListener('touchstart', onActivity, { passive: true });
    document.addEventListener('touchmove', onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    setupVertexAttrib(bubbleProg, aPos_bubble);
    setupVertexAttrib(blitProg, aPos_blit);

    var bubbleUniforms = {
      uCenter: uCenter_b, uResolution: uResolution_b, uRadius: uRadius_b,
      uRotation: uRotation_b, uWobble: uWobble_b, uOpac: uOpac_b,
      uShadow: uShadow_b, uPass: uPass_b, uTime: uTime_b, uSeed: uSeed_b,
      uFilmThickness: uFilmThickness_b, uReflectivity: uReflectivity_b
    };

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(idleTimer);
      stopLoop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('mousemove', onActivity);
      document.removeEventListener('keydown', onActivity);
      document.removeEventListener('scroll', onActivity, true);
      document.removeEventListener('wheel', onActivity);
      document.removeEventListener('touchstart', onActivity);
      document.removeEventListener('touchmove', onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
    }

    if (options.autoIdle) startIdleCycle();

    return {
      show: show,
      hide: hide,
      startIdleCycle: startIdleCycle,
      destroy: destroy
    };
  }

  var instance = null;

  return {
    init: function (options) {
      if (instance) instance.destroy();
      instance = createInstance(options);
      return instance;
    },
    show: function () { if (instance) instance.show(); },
    hide: function () { if (instance) instance.hide(); },
    destroy: function () {
      if (instance) {
        instance.destroy();
        instance = null;
      }
    }
  };
}));

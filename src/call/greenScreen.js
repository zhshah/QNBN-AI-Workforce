// Keys out the avatar video's pure green backdrop on the GPU, so whatever is behind the canvas (the hotel's branded
// stage) shows around the avatar. Straight from the video element: no pixels go through JavaScript.
const VERTEX = `
attribute vec2 position;
varying vec2 uv;
void main() {
  uv = vec2(position.x + 1.0, 1.0 - position.y) * 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

// Greenness = how far green rises above the other two channels. The backdrop is fully green (transparent), the avatar
// is not (opaque), anti-aliased edges fade between; leftover green spill on hair and edges is pulled back to neutral.
const FRAGMENT = `
precision mediump float;
uniform sampler2D frame;
varying vec2 uv;
void main() {
  vec4 c = texture2D(frame, uv);
  float other = max(c.r, c.b);
  float green = c.g - other;
  float alpha = 1.0 - smoothstep(0.08, 0.24, green);
  vec3 rgb = vec3(c.r, min(c.g, other + 0.02), c.b);
  gl_FragColor = vec4(rgb * alpha, alpha);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader error");
  return shader;
}

export class GreenScreen {
  /** A keyer on this canvas, or null when the browser has no WebGL (the avatar then keeps its own backdrop). */
  static create(canvas) {
    try {
      const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false });
      return gl ? new GreenScreen(canvas, gl) : null;
    } catch {
      return null;
    }
  }

  constructor(canvas, gl) {
    Object.assign(this, { canvas, gl });
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link error");
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [name, value] of [["TEXTURE_WRAP_S", "CLAMP_TO_EDGE"], ["TEXTURE_WRAP_T", "CLAMP_TO_EDGE"], ["TEXTURE_MIN_FILTER", "LINEAR"], ["TEXTURE_MAG_FILTER", "LINEAR"]]) {
      gl.texParameteri(gl.TEXTURE_2D, gl[name], gl[value]);
    }
  }

  /** Draws the video's frames (about 30 a second: the avatar streams at 25) until stopped. */
  play(video) {
    let shown = -1;
    let drawnAt = 0;
    const draw = (now) => {
      if (this.stopped) return;
      this.frame = requestAnimationFrame(draw);
      if (now - drawnAt < 30 || video.readyState < 2 || !video.videoWidth || video.currentTime === shown) return;
      drawnAt = now;
      shown = video.currentTime;
      const { canvas, gl } = this;
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    this.frame = requestAnimationFrame(draw);
  }

  /** Stops drawing; the last frame stays on the canvas, like a paused video. */
  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.frame);
  }
}

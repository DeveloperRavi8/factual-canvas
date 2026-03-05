/**
 * webglRenderer.js — WebGL2 GPU-Accelerated Fractal Renderer
 * 
 * Renders fractals entirely on the GPU using fragment shaders.
 * Each pixel's fractal iteration is computed in parallel on the GPU,
 * achieving orders-of-magnitude speedup over CPU rendering.
 * 
 * Performance techniques:
 * - All iterations per pixel run in the fragment shader (GPU-parallel)
 * - Mandelbrot cardioid/bulb interior detection (skips iteration)
 * - Smooth escape-time coloring computed on GPU
 * - Uniforms for all parameters (no recompilation on change)
 * - Single fullscreen quad draw call per frame
 */

// ─── Vertex Shader ───────────────────────────────────────────
// Simple fullscreen quad — two triangles covering [-1,1] clip space

const VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;

// Fullscreen quad vertices: two triangles
const vec2 positions[6] = vec2[6](
    vec2(-1, -1), vec2( 1, -1), vec2(-1,  1),
    vec2(-1,  1), vec2( 1, -1), vec2( 1,  1)
);

out vec2 vUV;

void main() {
    vec2 pos = positions[gl_VertexID];
    vUV = pos * 0.5 + 0.5; // [0,1] range
    gl_Position = vec4(pos, 0.0, 1.0);
}
`;

// ─── Fragment Shader ─────────────────────────────────────────
// Computes fractal iteration per pixel on GPU

const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;

in vec2 vUV;
out vec4 fragColor;

// ── View uniforms ──
uniform vec2 u_resolution;
uniform vec2 u_center;
uniform float u_zoom;
uniform float u_aspect;

// ── Fractal uniforms ──
uniform int u_maxIter;
uniform float u_escapeR2;
uniform int u_formula;      // 0=multibrot,1=julia,2=burningShip,3=phoenix,4=tricorn,5=celtic
uniform int u_mode;          // 0=mandelbrot, 1=julia
uniform float u_d;
uniform float u_p;
uniform vec2 u_juliaC;

// ── Coloring uniforms ──
uniform float u_paletteShift;
uniform int u_paletteType;

// ─── Hyperbolic helpers (not built-in in GLSL ES 3.0) ────
float _cosh(float x) { return (exp(x) + exp(-x)) * 0.5; }
float _sinh(float x) { return (exp(x) - exp(-x)) * 0.5; }

// ─── Complex Math ────────────────────────────────────────
vec2 cmul(vec2 a, vec2 b) {
    return vec2(a.x*b.x - a.y*b.y, a.x*b.y + a.y*b.x);
}

vec2 cpow(vec2 z, float n) {
    float r = length(z);
    if (r == 0.0) return vec2(0.0);
    float theta = atan(z.y, z.x);
    float rn = pow(r, n);
    return vec2(rn * cos(n*theta), rn * sin(n*theta));
}

vec2 csquare(vec2 z) {
    return vec2(z.x*z.x - z.y*z.y, 2.0*z.x*z.y);
}

vec2 ccube(vec2 z) {
    float x2 = z.x*z.x, y2 = z.y*z.y;
    return vec2(z.x*x2 - 3.0*z.x*y2, 3.0*x2*z.y - z.y*y2);
}

// ─── Mandelbrot Interior Detection ───────────────────────
bool inMainCardioid(vec2 c) {
    float q = (c.x - 0.25)*(c.x - 0.25) + c.y*c.y;
    return q*(q + (c.x - 0.25)) <= 0.25*c.y*c.y;
}

bool inPeriod2Bulb(vec2 c) {
    float t = c.x + 1.0;
    return t*t + c.y*c.y <= 0.0625;
}

// ─── HSL → RGB (must be declared before callers) ─────────
vec3 hsl2rgb(float h, float s, float l) {
    h = fract(h);
    float c = (1.0 - abs(2.0*l - 1.0)) * s;
    float x = c * (1.0 - abs(mod(h*6.0, 2.0) - 1.0));
    float m = l - c*0.5;
    vec3 rgb;
    float hue6 = h * 6.0;
    if      (hue6 < 1.0) rgb = vec3(c, x, 0);
    else if (hue6 < 2.0) rgb = vec3(x, c, 0);
    else if (hue6 < 3.0) rgb = vec3(0, c, x);
    else if (hue6 < 4.0) rgb = vec3(0, x, c);
    else if (hue6 < 5.0) rgb = vec3(x, 0, c);
    else                  rgb = vec3(c, 0, x);
    return rgb + m;
}

// ─── Palette Selection ───────────────────────────────────
vec3 getColor(float t, float shift) {
    t = fract(t + shift);
    if (u_paletteType == 0) {
        return hsl2rgb((210.0+t*120.0)/360.0, 0.8+0.2*sin(t*6.283185), 0.1+0.5*t);
    } else if (u_paletteType == 1) {
        return vec3(min(1.0,t*3.0), clamp(t*3.0-1.0,0.0,1.0), clamp(t*3.0-2.0,0.0,1.0));
    } else if (u_paletteType == 2) {
        float a = t*6.283185;
        return vec3(0.5+0.5*sin(a), 0.5+0.5*sin(a+2.094), 0.5+0.5*sin(a+4.189));
    } else if (u_paletteType == 3) {
        return hsl2rgb((270.0+t*90.0)/360.0, 0.7+0.3*sin(t*3.14159), 0.15+0.6*t);
    } else if (u_paletteType == 4) {
        return hsl2rgb(t, 0.85, 0.55);
    } else if (u_paletteType == 5) {
        return hsl2rgb((190.0+t*40.0)/360.0, 0.6+0.4*(1.0-t), 0.3+0.65*t);
    } else {
        return vec3(t);
    }
}

// ─── Main ────────────────────────────────────────────────
void main() {
    vec2 uv = vUV;
    float scale = 1.0 / (u_zoom * min(u_resolution.x, u_resolution.y));
    float cx_scale = scale;
    float cy_scale = scale;
    if (u_aspect > 1.0) cy_scale /= u_aspect;
    else                 cx_scale *= u_aspect;

    float x0 = u_center.x + (uv.x - 0.5) * u_resolution.x * cx_scale;
    float y0 = u_center.y + (uv.y - 0.5) * u_resolution.y * cy_scale;

    vec2 z, c;
    if (u_mode == 1) { z = vec2(x0,y0); c = u_juliaC; }
    else             { z = vec2(0.0);    c = vec2(x0,y0); }

    // Interior detection for standard Mandelbrot
    if (u_mode == 0 && u_formula == 0 && u_d == 2.0) {
        if (inMainCardioid(c) || inPeriod2Bulb(c)) {
            fragColor = vec4(0,0,0,1);
            return;
        }
    }

    float n = 0.0;
    float maxN = float(u_maxIter);
    vec2 prevZ = vec2(0.0);

    for (int i = 0; i < 10000; i++) {
        if (i >= u_maxIter) break;
        if (dot(z,z) > u_escapeR2) break;

        vec2 nz;
        if (u_formula == 0) {
            nz = (u_d==2.0) ? csquare(z)+c : (u_d==3.0) ? ccube(z)+c : cpow(z,u_d)+c;
        } else if (u_formula == 1) {
            nz = csquare(z) + c;
        } else if (u_formula == 2) {
            nz = csquare(abs(z)) + c;
        } else if (u_formula == 3) {
            nz = csquare(z) + c + u_p*prevZ;
            prevZ = z;
        } else if (u_formula == 4) {
            nz = csquare(vec2(z.x,-z.y)) + c;
        } else if (u_formula == 5) {
            vec2 z2 = csquare(z);
            nz = vec2(abs(z2.x), z2.y) + c;
        } else {
            nz = csquare(z) + c;
        }
        z = nz;
        n += 1.0;
    }

    if (n >= maxN) {
        fragColor = vec4(0,0,0,1);
    } else {
        float smooth_n = n + 1.0 - log2(max(1.0, log2(length(z))));
        vec3 col = getColor(fract(smooth_n / maxN * 4.0), u_paletteShift);
        fragColor = vec4(col, 1.0);
    }
}
`;

// ─── Palette name → index mapping ────────────────────────────

const PALETTE_INDEX = {
    ocean: 0,
    inferno: 1,
    neon: 2,
    cosmic: 3,
    rainbow: 4,
    ice: 5,
    mono: 6
};

// ─── Formula name → index mapping ────────────────────────────

const FORMULA_INDEX = {
    multibrot: 0,
    julia: 1,
    burningShip: 2,
    phoenix: 3,
    tricorn: 4,
    celtic: 5
};

// ─── WebGL Renderer Class ────────────────────────────────────

export class WebGLRenderer {
    constructor(canvas) {
        this.canvas = canvas;

        // Try WebGL2 first
        this.gl = canvas.getContext('webgl2', {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            preserveDrawingBuffer: true,  // needed for PNG export
            powerPreference: 'high-performance'
        });

        if (!this.gl) {
            throw new Error('WebGL2 not available');
        }

        this.program = null;
        this.uniforms = {};
        this.isReady = false;

        this._init();
    }

    /** Compile shaders and set up the program */
    _init() {
        const gl = this.gl;

        // Compile shaders
        const vs = this._compileShader(gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
        const fs = this._compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);

        if (!vs || !fs) return;

        // Link program
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            console.error('Program link failed:', gl.getProgramInfoLog(program));
            return;
        }

        this.program = program;
        gl.useProgram(program);

        // Cache uniform locations
        const uniformNames = [
            'u_resolution', 'u_center', 'u_zoom', 'u_aspect',
            'u_maxIter', 'u_escapeR2', 'u_formula', 'u_mode',
            'u_d', 'u_p', 'u_juliaC',
            'u_paletteShift', 'u_paletteType'
        ];

        for (const name of uniformNames) {
            this.uniforms[name] = gl.getUniformLocation(program, name);
        }

        // Set up viewport
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);

        // WebGL2 requires a bound VAO even when using gl_VertexID
        this.vao = gl.createVertexArray();
        gl.bindVertexArray(this.vao);

        this.isReady = true;
    }

    /** Compile a single shader, return null on failure */
    _compileShader(type, source) {
        const gl = this.gl;
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);

        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.error(
                type === gl.VERTEX_SHADER ? 'Vertex' : 'Fragment',
                'shader compile error:',
                gl.getShaderInfoLog(shader)
            );
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    }

    /** Update canvas size and viewport */
    resize(width, height) {
        this.canvas.width = width;
        this.canvas.height = height;
        this.gl.viewport(0, 0, width, height);
    }

    /**
     * Render a fractal frame with the given parameters.
     * This is a single draw call — all computation happens on GPU.
     * 
     * @param {Object} params - Rendering parameters
     */
    render(params) {
        if (!this.isReady) return;

        const gl = this.gl;

        // Set all uniforms
        gl.uniform2f(this.uniforms.u_resolution, this.canvas.width, this.canvas.height);
        gl.uniform2f(this.uniforms.u_center, params.centerX, params.centerY);
        gl.uniform1f(this.uniforms.u_zoom, params.zoom);
        gl.uniform1f(this.uniforms.u_aspect, this.canvas.width / this.canvas.height);

        gl.uniform1i(this.uniforms.u_maxIter, params.maxIter);
        gl.uniform1f(this.uniforms.u_escapeR2, params.escapeRadius * params.escapeRadius);

        const formulaIdx = FORMULA_INDEX[params.formulaName] ?? 0;
        gl.uniform1i(this.uniforms.u_formula, formulaIdx);
        gl.uniform1i(this.uniforms.u_mode, params.mode === 'julia' ? 1 : 0);

        gl.uniform1f(this.uniforms.u_d, params.d || 2);
        gl.uniform1f(this.uniforms.u_p, params.p || 0);
        gl.uniform2f(this.uniforms.u_juliaC, params.juliaRe, params.juliaIm);

        gl.uniform1f(this.uniforms.u_paletteShift, params.paletteShift || 0);
        const palIdx = PALETTE_INDEX[params.paletteName] ?? 0;
        gl.uniform1i(this.uniforms.u_paletteType, palIdx);

        // Draw fullscreen quad (6 vertices, no VBO needed with gl_VertexID)
        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    /** Check if a formula is GPU-supported */
    isFormulaSupported(formulaName) {
        return formulaName in FORMULA_INDEX;
    }

    /** Clean up WebGL resources */
    destroy() {
        const gl = this.gl;
        if (this.program) {
            gl.deleteProgram(this.program);
        }
        this.isReady = false;
    }
}

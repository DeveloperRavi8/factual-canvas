/**
 * fractalEngine.js — Fractal Rendering Orchestrator
 * 
 * Manages the rendering pipeline with these performance strategies:
 * 
 * 1. GPU PRIMARY: Uses WebGL2 fragment shaders for real-time rendering
 * 2. CPU FALLBACK: Web Workers for custom formulas or when WebGL unavailable
 * 3. PROGRESSIVE: Low-res preview → high-res refinement
 * 4. ADAPTIVE: Lower quality during interaction, higher when idle
 * 5. DIRTY FLAG: Only re-renders when parameters change
 * 6. ADAPTIVE ITERATIONS: maxIter scales with log(zoom)
 */

import { getFormula, getFormulaInfo } from './formulas.js';
import { WebGLRenderer } from './webglRenderer.js';
import { WorkerRenderer } from './workerRenderer.js';

// ─── Fractal Engine ──────────────────────────────────────────

export class FractalEngine {
    constructor(canvas) {
        this.canvas = canvas;

        // ── Renderers ──
        this.gpuRenderer = null;
        this.cpuRenderer = null;
        this.useGPU = false;

        // Try GPU first, fall back to CPU
        try {
            this.gpuRenderer = new WebGLRenderer(canvas);
            this.useGPU = true;
            console.log('✓ WebGL2 GPU renderer active');
        } catch (e) {
            console.warn('WebGL2 unavailable, using CPU workers:', e.message);
            this.cpuRenderer = new WorkerRenderer(canvas);
        }

        // Create CPU renderer as fallback for custom formulas even when GPU is available
        if (this.useGPU) {
            // We'll lazily create the CPU fallback canvas if needed
            this._cpuCanvas = null;
            this._cpuRenderer = null;
        }

        // ── View state ──
        this.centerX = -0.5;
        this.centerY = 0;
        this.zoom = 0.3;

        // ── Fractal parameters ──
        this.formulaName = 'multibrot';
        this.mode = 'mandelbrot';
        this.baseMaxIter = 200;
        this.maxIter = 200;
        this.escapeRadius = 4;
        this.params = { d: 2, p: -0.5, prevZRe: 0, prevZIm: 0 };
        this.juliaRe = -0.7269;
        this.juliaIm = 0.1889;

        // ── Animation ──
        this.animating = false;
        this.animSpeed = 1;
        this.animTime = 0;
        this.paletteSpeed = 0.5;
        this.paletteShift = 0;
        this.animateC = true;
        this.animateD = false;

        // ── Rendering ──
        this.paletteName = 'ocean';
        this.qualityMode = 'balanced';
        this.needsRender = true;
        this._dirty = true;

        // ── Progressive rendering ──
        this._progressivePass = 0;       // current pass: 0=low, 1=mid, 2=full
        this._progressiveTimer = null;
        this._isInteracting = false;
        this._interactionTimer = null;

        // ── Performance ──
        this.fps = 0;
        this.frameCount = 0;
        this.lastFpsTime = performance.now();
        this.renderTime = 0;

        // ── Interaction state ──
        this.isDragging = false;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.dragCenterX = 0;
        this.dragCenterY = 0;
        this.mouseComplexX = 0;
        this.mouseComplexY = 0;

        // ── Smooth Parameter Tweening ──
        // When parameters change via sliders, they tween smoothly
        // from current value to target value using eased interpolation.
        this._tweens = {};        // { paramPath: { current, target, speed } }
        this._tweenSpeed = 8;     // default lerp speed (higher = faster morph)

        // ── Callbacks ──
        this.onParamsChange = null;
        this.onStatsUpdate = null;

        // Initialize
        this._setupInteraction();
        this._resizeCanvas();
        window.addEventListener('resize', () => {
            this._resizeCanvas();
            this._markDirty();
        });
    }

    // ─── Dirty Flag System ───────────────────────────────────
    // Only render when something actually changed

    _markDirty() {
        this._dirty = true;
        this.needsRender = true;

        // Reset progressive rendering — start from low-res again
        this._progressivePass = 0;
        clearTimeout(this._progressiveTimer);
    }

    // ─── Smooth Parameter Tweening ────────────────────────────
    // Creates fluid morphing transitions between fractal shapes.
    // Uses exponential ease-out: value += (target - value) * speed * dt

    /**
     * Set a parameter to smoothly tween toward a target value.
     * @param {string} path  - Dot-path to the property, e.g. 'juliaRe', 'params.d'
     * @param {number} target - The target value to tween toward
     * @param {number} [speed] - Lerp speed (default: this._tweenSpeed)
     */
    tweenTo(path, target, speed) {
        const current = this._getNestedProp(path);
        this._tweens[path] = {
            target,
            speed: speed ?? this._tweenSpeed
        };
        this._markDirty();
    }

    /** Update all active tweens. Returns true if any are still active. */
    _updateTweens(dt) {
        let anyActive = false;
        for (const path in this._tweens) {
            const tw = this._tweens[path];
            const current = this._getNestedProp(path);
            const diff = tw.target - current;

            // If close enough, snap to target and remove tween
            if (Math.abs(diff) < 1e-8) {
                this._setNestedProp(path, tw.target);
                delete this._tweens[path];
                continue;
            }

            // Exponential ease-out interpolation
            const lerped = current + diff * Math.min(1, tw.speed * dt);
            this._setNestedProp(path, lerped);
            anyActive = true;
        }
        return anyActive;
    }

    /** Get a nested property by dot-path string */
    _getNestedProp(path) {
        const parts = path.split('.');
        let obj = this;
        for (const p of parts) obj = obj[p];
        return obj;
    }

    /** Set a nested property by dot-path string */
    _setNestedProp(path, value) {
        const parts = path.split('.');
        let obj = this;
        for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
        obj[parts[parts.length - 1]] = value;
    }

    // ─── Adaptive Iteration Scaling ──────────────────────────
    // More iterations at deep zoom for consistent detail

    _computeAdaptiveMaxIter() {
        const logZoom = Math.log2(Math.max(1, this.zoom));
        const adaptive = Math.round(this.baseMaxIter + logZoom * 30);
        return Math.min(adaptive, 4000); // cap to prevent GPU timeout
    }

    // ─── Canvas Management ───────────────────────────────────

    _resizeCanvas() {
        const dpr = this._getResolutionScale();
        const w = Math.floor(window.innerWidth * dpr);
        const h = Math.floor(window.innerHeight * dpr);

        this.canvas.style.width = window.innerWidth + 'px';
        this.canvas.style.height = window.innerHeight + 'px';

        // Only resize the active renderer
        if (this.useGPU) {
            this.gpuRenderer.resize(w, h);
        } else {
            this.cpuRenderer.resize(w, h);
        }

        this._dirty = true;
    }

    _getResolutionScale() {
        // During interaction, use lower resolution for speed
        if (this._isInteracting) return 0.5;

        switch (this.qualityMode) {
            case 'performance': return 0.5;
            case 'balanced': return Math.min(window.devicePixelRatio || 1, 1);
            case 'quality': return window.devicePixelRatio || 1;
            default: return 1;
        }
    }

    _getProgressiveScale(pass) {
        // Progressive rendering: each pass doubles resolution
        switch (pass) {
            case 0: return 0.25;  // 25% — instant preview
            case 1: return 0.5;   // 50% — quick refinement
            case 2: return 1.0;   // 100% — full quality
            default: return 1.0;
        }
    }

    _getProgressiveIter(pass) {
        // Fewer iterations for preview passes
        const fullIter = this._computeAdaptiveMaxIter();
        switch (pass) {
            case 0: return Math.min(fullIter, 80);   // fast preview
            case 1: return Math.min(fullIter, 200);   // medium
            case 2: return fullIter;                   // full
            default: return fullIter;
        }
    }

    // ─── Coordinate Mapping ──────────────────────────────────

    pixelToComplex(px, py) {
        const w = this.canvas.width;
        const h = this.canvas.height;
        const aspect = w / h;
        const scale = 1 / (this.zoom * Math.min(w, h));
        return [
            this.centerX + (px - w / 2) * scale * (aspect > 1 ? 1 : aspect),
            this.centerY + (py - h / 2) * scale * (aspect > 1 ? 1 / aspect : 1)
        ];
    }

    screenToCanvas(sx, sy) {
        const dpr = this._getResolutionScale();
        return [sx * dpr, sy * dpr];
    }

    // ─── Rendering ───────────────────────────────────────────

    _buildRenderParams(overrides = {}) {
        return {
            centerX: this.centerX,
            centerY: this.centerY,
            zoom: this.zoom,
            formulaName: this.formulaName,
            mode: this.mode,
            maxIter: overrides.maxIter ?? this.maxIter,
            escapeRadius: this.escapeRadius,
            juliaRe: this.juliaRe,
            juliaIm: this.juliaIm,
            d: this.params.d,
            p: this.params.p,
            paletteShift: this.paletteShift,
            paletteName: this.paletteName,
            ...overrides
        };
    }

    render() {
        const startTime = performance.now();

        // Update adaptive iteration count
        this.maxIter = this._computeAdaptiveMaxIter();

        if (this.useGPU && this.gpuRenderer.isReady) {
            // Check if formula is GPU-supported
            if (this.gpuRenderer.isFormulaSupported(this.formulaName)) {
                this._renderGPU();
            } else {
                // Custom formula — use CPU workers
                this._renderCPU();
            }
        } else {
            this._renderCPU();
        }

        this.renderTime = performance.now() - startTime;
        this._dirty = false;
        this.needsRender = false;
    }

    _renderGPU() {
        const params = this._buildRenderParams();
        this.gpuRenderer.render(params);
    }

    async _renderCPU() {
        if (!this.cpuRenderer) {
            // Lazy-create CPU renderer for custom formulas
            this.cpuRenderer = new WorkerRenderer(this.canvas);
        }
        const params = this._buildRenderParams();
        await this.cpuRenderer.render(params);
    }

    /** Progressive render: low → medium → high quality */
    _renderProgressive() {
        if (!this._dirty || this._isInteracting) return;

        const pass = this._progressivePass;

        // For GPU rendering, progressive = render with different iteration counts
        if (this.useGPU && this.gpuRenderer.isReady && this.gpuRenderer.isFormulaSupported(this.formulaName)) {
            const iterCount = this._getProgressiveIter(pass);
            const params = this._buildRenderParams({ maxIter: iterCount });
            this.gpuRenderer.render(params);
        }

        // Schedule next pass if not at full quality
        if (pass < 2) {
            this._progressivePass = pass + 1;
            this._progressiveTimer = setTimeout(() => {
                this._renderProgressive();
            }, pass === 0 ? 16 : 100); // 16ms for first upgrade, 100ms for final
        } else {
            this._dirty = false;
        }
    }

    // ─── Animation Loop ──────────────────────────────────────

    start() {
        this._animFrame = requestAnimationFrame((t) => this._loop(t));
    }

    stop() {
        if (this._animFrame) {
            cancelAnimationFrame(this._animFrame);
            this._animFrame = null;
        }
    }

    _loop(timestamp) {
        // FPS calculation
        this.frameCount++;
        const elapsed = timestamp - this.lastFpsTime;
        if (elapsed >= 500) {
            this.fps = Math.round((this.frameCount / elapsed) * 1000);
            this.frameCount = 0;
            this.lastFpsTime = timestamp;
        }

        // Animation updates
        if (this.animating) {
            const dt = 0.016 * this.animSpeed;
            this.animTime += dt;

            if (this.animateC) {
                this.juliaRe = -0.7269 + 0.3 * Math.sin(this.animTime * 0.5);
                this.juliaIm = 0.1889 + 0.3 * Math.cos(this.animTime * 0.7);
            }
            if (this.animateD) {
                this.params.d = 2 + Math.sin(this.animTime * 0.3);
            }

            this.paletteShift = (this.animTime * this.paletteSpeed * 0.1) % 1;
            this._markDirty();
            if (this.onParamsChange) this.onParamsChange();
        }

        // Smooth parameter tweening (independent of animate toggle)
        const tweenActive = this._updateTweens(0.016);
        if (tweenActive) {
            this._markDirty();
            if (this.onParamsChange) this.onParamsChange();
        }

        // Render only when dirty (or animating)
        if (this._dirty || this.needsRender) {
            const startTime = performance.now();

            if (this.useGPU && this.gpuRenderer.isReady && this.gpuRenderer.isFormulaSupported(this.formulaName)) {
                // GPU: render immediately at current quality; if not interacting, do progressive
                if (this._isInteracting || this.animating || tweenActive) {
                    // Fast render during interaction/animation/tweening
                    const iterCount = this._getProgressiveIter(tweenActive ? 1 : 0);
                    const params = this._buildRenderParams({ maxIter: iterCount });
                    this.gpuRenderer.render(params);
                } else {
                    // Progressive: start from low and refine
                    this._renderProgressive();
                }
            } else {
                this.render();
            }

            this.renderTime = performance.now() - startTime;
            this._dirty = false;
            this.needsRender = false;
        }

        // Update stats callback
        if (this.onStatsUpdate) {
            this.onStatsUpdate({
                fps: this.fps,
                renderTime: this.renderTime,
                zoom: this.zoom,
                centerX: this.centerX,
                centerY: this.centerY,
                mouseX: this.mouseComplexX,
                mouseY: this.mouseComplexY,
                maxIter: this.maxIter,
                formula: this.formulaName,
                gpu: this.useGPU && this.gpuRenderer?.isFormulaSupported(this.formulaName)
            });
        }

        this._animFrame = requestAnimationFrame((t) => this._loop(t));
    }

    // ─── User Interaction ────────────────────────────────────

    _startInteraction() {
        this._isInteracting = true;
        clearTimeout(this._interactionTimer);

        // During interaction: lower resolution for speed
        if (this.useGPU) {
            // GPU handles any resolution fine, just reduce iterations
        } else {
            this._resizeCanvas(); // triggers lower DPR
        }
    }

    _endInteraction() {
        clearTimeout(this._interactionTimer);
        this._interactionTimer = setTimeout(() => {
            this._isInteracting = false;
            this._progressivePass = 0;

            if (!this.useGPU) {
                this._resizeCanvas(); // restore full resolution
            }

            this._markDirty();
        }, 150); // 150ms debounce
    }

    _setupInteraction() {
        const canvas = this.canvas;

        // Mouse wheel → zoom
        canvas.addEventListener('wheel', (e) => {
            e.preventDefault();
            this._startInteraction();

            const rect = canvas.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const dpr = this.canvas.width / rect.width;
            const [mx, my] = this.pixelToComplex(sx * dpr, sy * dpr);

            const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
            this.zoom *= factor;

            this.centerX = mx - (mx - this.centerX) / factor;
            this.centerY = my - (my - this.centerY) / factor;

            this._markDirty();
            this._endInteraction();
        }, { passive: false });

        // Click + drag → pan
        canvas.addEventListener('mousedown', (e) => {
            if (e.button === 0) {
                this.isDragging = true;
                this.dragStartX = e.clientX;
                this.dragStartY = e.clientY;
                this.dragCenterX = this.centerX;
                this.dragCenterY = this.centerY;
                canvas.style.cursor = 'grabbing';
                this._startInteraction();
            }
        });

        window.addEventListener('mousemove', (e) => {
            const rect = canvas.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const dpr = this.canvas.width / rect.width;
            const [mx, my] = this.pixelToComplex(sx * dpr, sy * dpr);
            this.mouseComplexX = mx;
            this.mouseComplexY = my;

            if (this.isDragging) {
                const w = this.canvas.width;
                const h = this.canvas.height;
                const aspect = w / h;
                const scale = 1 / (this.zoom * Math.min(w, h));
                const xScale = scale * (aspect > 1 ? 1 : aspect);
                const yScale = scale * (aspect > 1 ? 1 / aspect : 1);

                const dpr = this.canvas.width / canvas.getBoundingClientRect().width;
                const dx = (e.clientX - this.dragStartX) * dpr;
                const dy = (e.clientY - this.dragStartY) * dpr;

                this.centerX = this.dragCenterX - dx * xScale;
                this.centerY = this.dragCenterY - dy * yScale;
                this._markDirty();
            }
        });

        window.addEventListener('mouseup', () => {
            if (this.isDragging) {
                this.isDragging = false;
                canvas.style.cursor = 'crosshair';
                this._endInteraction();
            }
        });

        // Double click → zoom into cursor
        canvas.addEventListener('dblclick', (e) => {
            e.preventDefault();
            const rect = canvas.getBoundingClientRect();
            const sx = e.clientX - rect.left;
            const sy = e.clientY - rect.top;
            const dpr = this.canvas.width / rect.width;
            const [mx, my] = this.pixelToComplex(sx * dpr, sy * dpr);

            this.centerX = mx;
            this.centerY = my;
            this.zoom *= 4;
            this._markDirty();
        });

        // Touch support
        let lastTouchDist = 0;
        let touchStartX = 0, touchStartY = 0;

        canvas.addEventListener('touchstart', (e) => {
            e.preventDefault();
            this._startInteraction();
            if (e.touches.length === 1) {
                this.isDragging = true;
                touchStartX = e.touches[0].clientX;
                touchStartY = e.touches[0].clientY;
                this.dragCenterX = this.centerX;
                this.dragCenterY = this.centerY;
            } else if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                lastTouchDist = Math.sqrt(dx * dx + dy * dy);
            }
        }, { passive: false });

        canvas.addEventListener('touchmove', (e) => {
            e.preventDefault();
            if (e.touches.length === 1 && this.isDragging) {
                const w = this.canvas.width;
                const h = this.canvas.height;
                const aspect = w / h;
                const scale = 1 / (this.zoom * Math.min(w, h));
                const xScale = scale * (aspect > 1 ? 1 : aspect);
                const yScale = scale * (aspect > 1 ? 1 / aspect : 1);

                const dpr = this.canvas.width / canvas.getBoundingClientRect().width;
                const dx = (e.touches[0].clientX - touchStartX) * dpr;
                const dy = (e.touches[0].clientY - touchStartY) * dpr;

                this.centerX = this.dragCenterX - dx * xScale;
                this.centerY = this.dragCenterY - dy * yScale;
                this._markDirty();
            } else if (e.touches.length === 2) {
                const dx = e.touches[0].clientX - e.touches[1].clientX;
                const dy = e.touches[0].clientY - e.touches[1].clientY;
                const dist = Math.sqrt(dx * dx + dy * dy);
                if (lastTouchDist > 0) {
                    this.zoom *= dist / lastTouchDist;
                    this._markDirty();
                }
                lastTouchDist = dist;
            }
        }, { passive: false });

        canvas.addEventListener('touchend', () => {
            this.isDragging = false;
            lastTouchDist = 0;
            this._endInteraction();
        });

        canvas.style.cursor = 'crosshair';
    }

    // ─── Public API ──────────────────────────────────────────

    setFormula(name) {
        this.formulaName = name;
        const info = getFormulaInfo(name);
        if (info) {
            this.mode = info.defaultMode || 'mandelbrot';
            if (info.defaultCenter) {
                this.centerX = info.defaultCenter[0];
                this.centerY = info.defaultCenter[1];
            }
            if (info.defaultZoom) this.zoom = info.defaultZoom;
            if (info.defaultC) {
                this.juliaRe = info.defaultC[0];
                this.juliaIm = info.defaultC[1];
            }
            if (info.defaultP !== undefined) this.params.p = info.defaultP;
        }
        this._markDirty();
    }

    setQuality(mode) {
        this.qualityMode = mode;
        this._resizeCanvas();
        this._markDirty();
    }

    setPalette(name) {
        this.paletteName = name;
        this._markDirty();
    }

    resetView() {
        const info = getFormulaInfo(this.formulaName);
        if (info) {
            this.centerX = info.defaultCenter?.[0] ?? -0.5;
            this.centerY = info.defaultCenter?.[1] ?? 0;
            this.zoom = info.defaultZoom ?? 0.3;
        } else {
            this.centerX = -0.5;
            this.centerY = 0;
            this.zoom = 0.3;
        }
        this._markDirty();
    }

    randomize() {
        this.tweenTo('juliaRe', (Math.random() - 0.5) * 3, 4);
        this.tweenTo('juliaIm', (Math.random() - 0.5) * 3, 4);
        this.tweenTo('params.d', 2 + Math.floor(Math.random() * 5), 3);
        this.tweenTo('params.p', (Math.random() - 0.5) * 2, 3);

        const paletteNames = this.getPaletteNames();
        this.paletteName = paletteNames[Math.floor(Math.random() * paletteNames.length)];

        this._markDirty();
    }

    exportPNG(filename = 'fractal.png') {
        // For GPU renderer: force a full-quality render first
        if (this.useGPU && this.gpuRenderer.isReady) {
            const fullIter = this._computeAdaptiveMaxIter();
            const params = this._buildRenderParams({ maxIter: fullIter });
            this.gpuRenderer.render(params);
        }

        const link = document.createElement('a');
        link.download = filename;
        link.href = this.canvas.toDataURL('image/png');
        link.click();
    }

    exportHighRes(scale = 2) {
        const origW = this.canvas.width;
        const origH = this.canvas.height;

        if (this.useGPU) {
            this.gpuRenderer.resize(origW * scale, origH * scale);
            const fullIter = this._computeAdaptiveMaxIter();
            const params = this._buildRenderParams({ maxIter: fullIter });
            this.gpuRenderer.render(params);
        }

        this.exportPNG('fractal_highres.png');

        if (this.useGPU) {
            this.gpuRenderer.resize(origW, origH);
        }
        this._markDirty();
    }

    getPaletteNames() {
        return ['ocean', 'inferno', 'neon', 'cosmic', 'rainbow', 'ice', 'mono'];
    }

    toggleFullscreen() {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(() => {});
        } else {
            document.exitFullscreen();
        }
    }

    getState() {
        return {
            formulaName: this.formulaName,
            mode: this.mode,
            centerX: this.centerX,
            centerY: this.centerY,
            zoom: this.zoom,
            maxIter: this.baseMaxIter,
            escapeRadius: this.escapeRadius,
            juliaRe: this.juliaRe,
            juliaIm: this.juliaIm,
            params: { ...this.params },
            paletteName: this.paletteName,
            qualityMode: this.qualityMode,
            animSpeed: this.animSpeed,
            paletteSpeed: this.paletteSpeed
        };
    }

    loadState(state) {
        Object.assign(this, state);
        if (state.params) this.params = { ...state.params };
        if (state.maxIter) this.baseMaxIter = state.maxIter;
        this._resizeCanvas();
        this._markDirty();
    }
}

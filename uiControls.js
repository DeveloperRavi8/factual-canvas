/**
 * uiControls.js — UI Control Panel & Formula Editor
 * 
 * Creates a floating glassmorphism control panel with:
 * - Formula selector dropdown
 * - Parameter sliders
 * - Action buttons
 * - Real-time info display
 * - Formula editor for custom expressions
 */

import { getFormulaNames, getFormulaInfo, addFormula } from './formulas.js';
import { parseFormulaSync, validateExpression, initParser } from './formulaParser.js';

export class UIControls {
    constructor(engine) {
        this.engine = engine;
        this.collapsed = false;
        this.editorVisible = false;
        this.presetsVisible = false;

        // Preset gallery
        this.presets = [
            { name: 'Classic Mandelbrot', formula: 'multibrot', mode: 'mandelbrot', d: 2, cRe: 0, cIm: 0, zoom: 0.3, cx: -0.5, cy: 0, palette: 'ocean' },
            { name: 'Seahorse Valley', formula: 'multibrot', mode: 'mandelbrot', d: 2, cRe: 0, cIm: 0, zoom: 50, cx: -0.747, cy: 0.1, palette: 'cosmic' },
            { name: 'Spiral Julia', formula: 'julia', mode: 'julia', d: 2, cRe: -0.7269, cIm: 0.1889, zoom: 0.35, cx: 0, cy: 0, palette: 'neon' },
            { name: 'Lightning Julia', formula: 'julia', mode: 'julia', d: 2, cRe: -0.4, cIm: 0.6, zoom: 0.3, cx: 0, cy: 0, palette: 'inferno' },
            { name: 'Dendrite Julia', formula: 'julia', mode: 'julia', d: 2, cRe: 0, cIm: 1, zoom: 0.3, cx: 0, cy: 0, palette: 'ice' },
            { name: 'Burning Ship', formula: 'burningShip', mode: 'mandelbrot', d: 2, cRe: 0, cIm: 0, zoom: 0.25, cx: -0.4, cy: -0.5, palette: 'inferno' },
            { name: 'Phoenix Fire', formula: 'phoenix', mode: 'julia', d: 2, cRe: 0.5667, cIm: 0, zoom: 0.35, cx: 0, cy: 0, palette: 'inferno', p: -0.5 },
            { name: 'Tricorn', formula: 'tricorn', mode: 'mandelbrot', d: 2, cRe: 0, cIm: 0, zoom: 0.3, cx: 0, cy: 0, palette: 'cosmic' },
            { name: 'Cubic Mandelbrot', formula: 'multibrot', mode: 'mandelbrot', d: 3, cRe: 0, cIm: 0, zoom: 0.3, cx: 0, cy: 0, palette: 'rainbow' },
            { name: 'Celtic Knot', formula: 'celtic', mode: 'mandelbrot', d: 2, cRe: 0, cIm: 0, zoom: 0.3, cx: 0, cy: 0, palette: 'neon' },
        ];

        this._build();
        this._connectEngine();
    }

    async init() {
        await initParser();
    }

    // ─── Build UI ────────────────────────────────────────────

    _build() {
        const panel = document.createElement('div');
        panel.id = 'control-panel';
        panel.innerHTML = this._panelHTML();
        document.body.appendChild(panel);

        // Info bar at bottom-left
        const info = document.createElement('div');
        info.id = 'info-bar';
        info.innerHTML = this._infoBarHTML();
        document.body.appendChild(info);

        // Store references
        this.panel = panel;
        this.infoBar = info;

        this._bindEvents();
    }

    _panelHTML() {
        const formulas = getFormulaNames();
        const palettes = this.engine.getPaletteNames();

        return `
            <div class="panel-header" id="panel-header">
                <h2>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="12" cy="12" r="3"/>
                        <path d="M12 1v4M12 19v4M4.22 4.22l2.83 2.83M16.95 16.95l2.83 2.83M1 12h4M19 12h4M4.22 19.78l2.83-2.83M16.95 7.05l2.83-2.83"/>
                    </svg>
                    Fractal Lab
                </h2>
                <button id="btn-collapse" class="icon-btn" title="Collapse">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="6 9 12 15 18 9"/>
                    </svg>
                </button>
            </div>

            <div class="panel-body" id="panel-body">
                <!-- Formula Selection -->
                <div class="control-group">
                    <label>Formula</label>
                    <select id="sel-formula">${formulas.map(f => {
            const info = getFormulaInfo(f);
            return `<option value="${f}">${info?.name || f}</option>`;
        }).join('')}</select>
                </div>

                <div class="control-group">
                    <label>Mode</label>
                    <div class="toggle-group">
                        <button id="btn-mandelbrot" class="toggle-btn active">Mandelbrot</button>
                        <button id="btn-julia" class="toggle-btn">Julia</button>
                    </div>
                </div>

                <!-- Palette -->
                <div class="control-group">
                    <label>Palette</label>
                    <select id="sel-palette">${palettes.map(p =>
            `<option value="${p}">${p.charAt(0).toUpperCase() + p.slice(1)}</option>`
        ).join('')}</select>
                </div>

                <!-- Sliders -->
                <div class="control-group">
                    <label>Exponent (d) <span id="val-d" class="val-display">2</span></label>
                    <input type="range" id="slider-d" min="1" max="8" step="0.1" value="2">
                </div>

                <div class="control-group">
                    <label>Iterations <span id="val-iter" class="val-display">200</span></label>
                    <input type="range" id="slider-iter" min="50" max="2000" step="10" value="200">
                </div>

                <div class="control-group">
                    <label>Escape Radius <span id="val-escape" class="val-display">4</span></label>
                    <input type="range" id="slider-escape" min="2" max="100" step="1" value="4">
                </div>

                <div class="control-group">
                    <label>c (real) <span id="val-cre" class="val-display">-0.7269</span></label>
                    <input type="range" id="slider-cre" min="-2" max="2" step="0.001" value="-0.7269">
                </div>

                <div class="control-group">
                    <label>c (imag) <span id="val-cim" class="val-display">0.1889</span></label>
                    <input type="range" id="slider-cim" min="-2" max="2" step="0.001" value="0.1889">
                </div>

                <div class="control-group" id="group-phoenix" style="display:none">
                    <label>Phoenix (p) <span id="val-p" class="val-display">-0.5</span></label>
                    <input type="range" id="slider-p" min="-1" max="1" step="0.01" value="-0.5">
                </div>

                <div class="control-group">
                    <label>Color Speed <span id="val-cspeed" class="val-display">0.5</span></label>
                    <input type="range" id="slider-cspeed" min="0" max="10" step="0.1" value="0.5">
                </div>

                <div class="control-group">
                    <label>Animation Speed <span id="val-aspeed" class="val-display">1</span></label>
                    <input type="range" id="slider-aspeed" min="0" max="5" step="0.1" value="1">
                </div>

                <!-- Quality -->
                <div class="control-group">
                    <label>Quality</label>
                    <div class="toggle-group triple">
                        <button id="btn-perf" class="toggle-btn">Fast</button>
                        <button id="btn-balanced" class="toggle-btn active">Balanced</button>
                        <button id="btn-quality" class="toggle-btn">HD</button>
                    </div>
                </div>

                <!-- Action Buttons -->
                <div class="button-row">
                    <button id="btn-animate" class="action-btn accent" title="Toggle Animation">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21"/></svg>
                        Animate
                    </button>
                    <button id="btn-reset" class="action-btn" title="Reset View">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
                        Reset
                    </button>
                    <button id="btn-random" class="action-btn" title="Randomize">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
                        Random
                    </button>
                </div>

                <div class="button-row">
                    <button id="btn-export" class="action-btn" title="Export PNG">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                        PNG
                    </button>
                    <button id="btn-fullscreen" class="action-btn" title="Fullscreen">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
                        Full
                    </button>
                    <button id="btn-presets" class="action-btn" title="Preset Gallery">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                        Presets
                    </button>
                </div>

                <!-- Preset Gallery -->
                <div id="preset-gallery" class="preset-gallery" style="display:none">
                    ${this.presets.map((p, i) => `
                        <button class="preset-item" data-preset="${i}">${p.name}</button>
                    `).join('')}
                </div>

                <!-- Formula Editor (collapsible) -->
                <div class="control-group">
                    <button id="btn-editor-toggle" class="section-toggle">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" id="editor-arrow"><polyline points="6 9 12 15 18 9"/></svg>
                        Formula Editor
                    </button>
                </div>

                <div id="formula-editor" class="formula-editor" style="display:none">
                    <textarea id="formula-input" placeholder="Enter formula, e.g: z^3 + c&#10;sin(z) + c&#10;z^2 + sin(z) + c" rows="3" spellcheck="false"></textarea>
                    <input type="text" id="formula-name" placeholder="Formula name" spellcheck="false">
                    <div class="editor-actions">
                        <button id="btn-add-formula" class="action-btn accent">Add Formula</button>
                        <button id="btn-validate" class="action-btn">Validate</button>
                    </div>
                    <div id="formula-status" class="formula-status"></div>
                </div>
            </div>
        `;
    }

    _infoBarHTML() {
        return `
            <div class="info-item"><span id="info-gpu" class="gpu-badge">GPU</span></div>
            <div class="info-divider">|</div>
            <div class="info-item"><span class="info-label">FPS</span> <span id="info-fps">0</span></div>
            <div class="info-divider">|</div>
            <div class="info-item"><span class="info-label">Zoom</span> <span id="info-zoom">1.00×</span></div>
            <div class="info-divider">|</div>
            <div class="info-item"><span class="info-label">Cursor</span> <span id="info-cursor">0 + 0i</span></div>
            <div class="info-divider">|</div>
            <div class="info-item"><span class="info-label">Iter</span> <span id="info-iter">200</span></div>
            <div class="info-divider">|</div>
            <div class="info-item"><span class="info-label">Render</span> <span id="info-render">0ms</span></div>
        `;
    }

    // ─── Event Binding ───────────────────────────────────────

    _bindEvents() {
        const $ = (id) => document.getElementById(id);

        // Collapse panel
        $('btn-collapse').addEventListener('click', () => {
            this.collapsed = !this.collapsed;
            $('panel-body').style.display = this.collapsed ? 'none' : 'block';
            $('btn-collapse').querySelector('svg').style.transform = this.collapsed ? 'rotate(-90deg)' : '';
        });

        // Formula selector
        $('sel-formula').addEventListener('change', (e) => {
            this.engine.setFormula(e.target.value);
            this._updateUIFromEngine();
        });

        // Mode toggle
        $('btn-mandelbrot').addEventListener('click', () => {
            this.engine.mode = 'mandelbrot';
            $('btn-mandelbrot').classList.add('active');
            $('btn-julia').classList.remove('active');
            this.engine._markDirty();
        });
        $('btn-julia').addEventListener('click', () => {
            this.engine.mode = 'julia';
            $('btn-julia').classList.add('active');
            $('btn-mandelbrot').classList.remove('active');
            this.engine._markDirty();
        });

        // Palette
        $('sel-palette').addEventListener('change', (e) => {
            this.engine.setPalette(e.target.value);
        });

        // Sliders — c, d, p use tweenTo() for smooth morphing; others are instant
        this._bindSlider('slider-d', 'val-d', (v) => { this.engine.tweenTo('params.d', v, 6); });
        this._bindSlider('slider-iter', 'val-iter', (v) => { this.engine.baseMaxIter = Math.round(v); this.engine._markDirty(); }, true);
        this._bindSlider('slider-escape', 'val-escape', (v) => { this.engine.escapeRadius = v; this.engine._markDirty(); }, true);
        this._bindSlider('slider-cre', 'val-cre', (v) => { this.engine.tweenTo('juliaRe', v); });
        this._bindSlider('slider-cim', 'val-cim', (v) => { this.engine.tweenTo('juliaIm', v); });
        this._bindSlider('slider-p', 'val-p', (v) => { this.engine.tweenTo('params.p', v, 6); });
        this._bindSlider('slider-cspeed', 'val-cspeed', (v) => { this.engine.paletteSpeed = v; });
        this._bindSlider('slider-aspeed', 'val-aspeed', (v) => { this.engine.animSpeed = v; });

        // Quality buttons
        $('btn-perf').addEventListener('click', () => {
            this._setQualityActive('btn-perf');
            this.engine.setQuality('performance');
        });
        $('btn-balanced').addEventListener('click', () => {
            this._setQualityActive('btn-balanced');
            this.engine.setQuality('balanced');
        });
        $('btn-quality').addEventListener('click', () => {
            this._setQualityActive('btn-quality');
            this.engine.setQuality('quality');
        });

        // Action buttons
        $('btn-animate').addEventListener('click', () => {
            this.engine.animating = !this.engine.animating;
            $('btn-animate').classList.toggle('active', this.engine.animating);
            $('btn-animate').innerHTML = this.engine.animating
                ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg> Pause'
                : '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21"/></svg> Animate';
        });

        $('btn-reset').addEventListener('click', () => {
            this.engine.resetView();
            this._updateUIFromEngine();
        });

        $('btn-random').addEventListener('click', () => {
            this.engine.randomize();
            this._updateUIFromEngine();
        });

        $('btn-export').addEventListener('click', () => {
            this.engine.exportPNG();
        });

        $('btn-fullscreen').addEventListener('click', () => {
            this.engine.toggleFullscreen();
        });

        // Presets
        $('btn-presets').addEventListener('click', () => {
            this.presetsVisible = !this.presetsVisible;
            $('preset-gallery').style.display = this.presetsVisible ? 'grid' : 'none';
        });

        document.querySelectorAll('.preset-item').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const idx = parseInt(e.target.dataset.preset);
                this._loadPreset(this.presets[idx]);
            });
        });

        // Formula editor toggle
        $('btn-editor-toggle').addEventListener('click', () => {
            this.editorVisible = !this.editorVisible;
            $('formula-editor').style.display = this.editorVisible ? 'block' : 'none';
            $('editor-arrow').style.transform = this.editorVisible ? 'rotate(180deg)' : '';
        });

        // Validate formula
        $('btn-validate').addEventListener('click', () => {
            const expr = $('formula-input').value.trim();
            if (!expr) {
                this._setStatus('Enter an expression first', 'error');
                return;
            }
            const result = validateExpression(expr);
            if (result.valid) {
                this._setStatus('✓ Valid expression', 'success');
            } else {
                this._setStatus(`✗ ${result.error}`, 'error');
            }
        });

        // Add formula
        $('btn-add-formula').addEventListener('click', () => {
            const expr = $('formula-input').value.trim();
            const name = $('formula-name').value.trim() || `Custom ${Date.now() % 1000}`;

            if (!expr) {
                this._setStatus('Enter an expression first', 'error');
                return;
            }

            try {
                const fn = parseFormulaSync(expr);
                // Test the function
                fn(0, 0, 0.5, 0.5, { d: 2, p: 0 });

                const key = addFormula(name, fn, {
                    name: name,
                    description: expr,
                    defaultMode: 'julia'
                });

                // Update dropdown
                const option = document.createElement('option');
                option.value = key;
                option.textContent = name;
                $('sel-formula').appendChild(option);
                $('sel-formula').value = key;
                this.engine.setFormula(key);

                this._setStatus(`✓ Added "${name}" — now rendering`, 'success');
                this._updateUIFromEngine();
            } catch (e) {
                this._setStatus(`✗ ${e.message}`, 'error');
            }
        });

        // Engine callbacks
        this.engine.onStatsUpdate = (stats) => this._updateStats(stats);
        this.engine.onParamsChange = () => this._updateUIFromEngine();
    }

    _bindSlider(sliderId, valId, callback, isInt = false) {
        const slider = document.getElementById(sliderId);
        const valSpan = document.getElementById(valId);
        slider.addEventListener('input', () => {
            const v = parseFloat(slider.value);
            valSpan.textContent = isInt ? Math.round(v) : v.toFixed(slider.step < 0.1 ? 3 : 1);
            callback(v);
        });
    }

    _setQualityActive(activeId) {
        ['btn-perf', 'btn-balanced', 'btn-quality'].forEach(id => {
            document.getElementById(id).classList.toggle('active', id === activeId);
        });
    }

    _setStatus(msg, type = 'info') {
        const el = document.getElementById('formula-status');
        el.textContent = msg;
        el.className = `formula-status ${type}`;
        if (type === 'success') {
            setTimeout(() => { el.textContent = ''; }, 3000);
        }
    }

    // ─── UI State Sync ───────────────────────────────────────

    _updateUIFromEngine() {
        const e = this.engine;
        const $ = (id) => document.getElementById(id);

        $('sel-formula').value = e.formulaName;
        $('sel-palette').value = e.paletteName;

        $('slider-d').value = e.params.d;
        $('val-d').textContent = e.params.d.toFixed(1);

        $('slider-iter').value = e.baseMaxIter;
        $('val-iter').textContent = e.baseMaxIter;

        $('slider-escape').value = e.escapeRadius;
        $('val-escape').textContent = e.escapeRadius;

        $('slider-cre').value = e.juliaRe;
        $('val-cre').textContent = e.juliaRe.toFixed(3);

        $('slider-cim').value = e.juliaIm;
        $('val-cim').textContent = e.juliaIm.toFixed(3);

        $('slider-p').value = e.params.p;
        $('val-p').textContent = e.params.p.toFixed(2);

        $('slider-cspeed').value = e.paletteSpeed;
        $('val-cspeed').textContent = e.paletteSpeed.toFixed(1);

        $('slider-aspeed').value = e.animSpeed;
        $('val-aspeed').textContent = e.animSpeed.toFixed(1);

        // Show/hide phoenix param
        const info = getFormulaInfo(e.formulaName);
        $('group-phoenix').style.display = (info?.usesP) ? 'block' : 'none';

        // Update mode buttons
        $('btn-mandelbrot').classList.toggle('active', e.mode === 'mandelbrot');
        $('btn-julia').classList.toggle('active', e.mode === 'julia');
    }

    _updateStats(stats) {
        const $ = (id) => document.getElementById(id);
        const gpuBadge = $('info-gpu');
        if (gpuBadge) {
            gpuBadge.textContent = stats.gpu ? 'GPU' : 'CPU';
            gpuBadge.className = stats.gpu ? 'gpu-badge gpu-on' : 'gpu-badge gpu-off';
        }
        $('info-fps').textContent = stats.fps;
        $('info-zoom').textContent = this._formatZoom(stats.zoom);
        $('info-cursor').textContent = `${stats.mouseX.toFixed(6)} ${stats.mouseY >= 0 ? '+' : '−'} ${Math.abs(stats.mouseY).toFixed(6)}i`;
        $('info-iter').textContent = stats.maxIter;
        $('info-render').textContent = `${stats.renderTime.toFixed(0)}ms`;
    }

    _formatZoom(zoom) {
        if (zoom >= 1e9) return (zoom / 1e9).toFixed(1) + 'G×';
        if (zoom >= 1e6) return (zoom / 1e6).toFixed(1) + 'M×';
        if (zoom >= 1e3) return (zoom / 1e3).toFixed(1) + 'K×';
        return zoom.toFixed(2) + '×';
    }

    _loadPreset(preset) {
        const e = this.engine;
        e.formulaName = preset.formula;
        e.mode = preset.mode;

        // Smooth morph to new parameters
        e.tweenTo('params.d', preset.d, 5);
        e.tweenTo('juliaRe', preset.cRe, 5);
        e.tweenTo('juliaIm', preset.cIm, 5);
        if (preset.p !== undefined) e.tweenTo('params.p', preset.p, 5);

        // View and palette change instantly
        e.zoom = preset.zoom;
        e.centerX = preset.cx;
        e.centerY = preset.cy;
        e.paletteName = preset.palette;

        e._markDirty();
        this._updateUIFromEngine();
    }

    _connectEngine() {
        this._updateUIFromEngine();
    }
}

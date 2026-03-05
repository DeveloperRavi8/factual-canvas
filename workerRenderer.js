/**
 * workerRenderer.js — Multi-threaded CPU Fallback Renderer
 * 
 * When WebGL is unavailable (or for custom formulas not in the shader),
 * this module tiles the canvas and dispatches rendering to Web Workers.
 * 
 * Each worker renders a rectangular tile independently.
 * Results are composited onto the canvas via putImageData.
 * 
 * Performance notes:
 * - Uses navigator.hardwareConcurrency to match CPU core count
 * - Tiles are distributed round-robin to idle workers
 * - Buffers are transferred (zero-copy) between threads
 */

export class WorkerRenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d', { willReadFrequently: false });

        // Create worker pool matching available CPU cores
        const coreCount = navigator.hardwareConcurrency || 4;
        this.workerCount = Math.min(coreCount, 8);
        this.workers = [];
        this.pendingTiles = 0;
        this.onComplete = null;
        this._renderGeneration = 0; // cancel stale renders

        this._initWorkers();
    }

    _initWorkers() {
        for (let i = 0; i < this.workerCount; i++) {
            const worker = new Worker('./fractalWorker.js');
            worker.onmessage = (e) => this._onTileComplete(e.data);
            worker.onerror = (err) => console.error('Worker error:', err);
            this.workers.push(worker);
        }
    }

    /**
     * Render a fractal frame using Web Workers.
     * Splits canvas into tiles and dispatches to worker pool.
     * 
     * @param {Object} params - Same parameter set as WebGLRenderer
     * @returns {Promise} - resolves when all tiles are composited
     */
    render(params) {
        return new Promise((resolve) => {
            const generation = ++this._renderGeneration;
            const w = this.canvas.width;
            const h = this.canvas.height;

            // Tile layout: split into rows matching worker count
            const tileRows = Math.min(this.workerCount, Math.ceil(h / 64));
            const tileCols = Math.ceil(this.workerCount / tileRows);
            const tileH = Math.ceil(h / tileRows);
            const tileW = Math.ceil(w / tileCols);

            this.pendingTiles = tileRows * tileCols;
            this.onComplete = resolve;
            this._currentGeneration = generation;

            let workerIdx = 0;
            let tileId = 0;

            for (let row = 0; row < tileRows; row++) {
                for (let col = 0; col < tileCols; col++) {
                    const tileX = col * tileW;
                    const tileY = row * tileH;
                    const tw = Math.min(tileW, w - tileX);
                    const th = Math.min(tileH, h - tileY);

                    if (tw <= 0 || th <= 0) {
                        this.pendingTiles--;
                        continue;
                    }

                    this.workers[workerIdx % this.workerCount].postMessage({
                        tileId: tileId++,
                        tileX, tileY,
                        tileW: tw, tileH: th,
                        canvasW: w, canvasH: h,
                        centerX: params.centerX,
                        centerY: params.centerY,
                        zoom: params.zoom,
                        formulaName: params.formulaName,
                        mode: params.mode,
                        maxIter: params.maxIter,
                        escapeRadius: params.escapeRadius,
                        juliaRe: params.juliaRe,
                        juliaIm: params.juliaIm,
                        d: params.d || 2,
                        p: params.p || 0,
                        paletteShift: params.paletteShift || 0,
                        paletteName: params.paletteName || 'ocean',
                        generation
                    });

                    workerIdx++;
                }
            }

            if (this.pendingTiles === 0) resolve();
        });
    }

    /** Handle a completed tile from a worker */
    _onTileComplete(data) {
        // Discard results from stale renders
        if (data.generation && data.generation !== this._currentGeneration) return;

        const { tileX, tileY, tileW, tileH, buf } = data;
        const imageData = new ImageData(new Uint8ClampedArray(buf), tileW, tileH);
        this.ctx.putImageData(imageData, tileX, tileY);

        this.pendingTiles--;
        if (this.pendingTiles <= 0 && this.onComplete) {
            this.onComplete();
            this.onComplete = null;
        }
    }

    /** Resize canvas */
    resize(width, height) {
        this.canvas.width = width;
        this.canvas.height = height;
    }

    /** Terminate all workers */
    destroy() {
        this.workers.forEach(w => w.terminate());
        this.workers = [];
    }
}

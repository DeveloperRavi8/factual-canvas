/**
 * formulaParser.js — Expression Parser for Custom Fractal Formulas
 * 
 * Converts user-typed math expressions (e.g., "z^3 + c", "sin(z) + c")
 * into executable JavaScript iteration functions.
 * 
 * Pipeline: Input String → Tokenizer → Parser (AST) → Code Generator → Function
 * 
 * The generated function has the standard fractal formula signature:
 *   (zr, zi, cr, ci, params) => [newZRe, newZIm]
 */

import {
    cAdd, cSub, cMul, cDiv, cPow, cPowComplex,
    cSin, cCos, cExp, cAbs, cNeg, cScale,
    cLog, cConj
} from './complexMath.js';

// ─── Token Types ─────────────────────────────────────────────

const TOKEN = {
    NUMBER: 'NUMBER',
    IDENT: 'IDENT',
    OP: 'OP',
    LPAREN: 'LPAREN',
    RPAREN: 'RPAREN',
    COMMA: 'COMMA',
    PIPE: 'PIPE',
    EOF: 'EOF'
};

// ─── Tokenizer ───────────────────────────────────────────────

/**
 * Splits an expression string into a flat list of tokens.
 * Supports numbers, identifiers, operators, parentheses, and pipe (|) for abs.
 */
function tokenize(expr) {
    const tokens = [];
    let i = 0;
    const len = expr.length;

    while (i < len) {
        const ch = expr[i];

        // Skip whitespace
        if (/\s/.test(ch)) { i++; continue; }

        // Numbers (including decimals)
        if (/[0-9.]/.test(ch)) {
            let num = '';
            while (i < len && /[0-9.]/.test(expr[i])) {
                num += expr[i++];
            }
            tokens.push({ type: TOKEN.NUMBER, value: parseFloat(num) });
            continue;
        }

        // Identifiers (z, c, i, pi, e, sin, cos, exp, abs, d, p)
        if (/[a-zA-Z_]/.test(ch)) {
            let id = '';
            while (i < len && /[a-zA-Z0-9_]/.test(expr[i])) {
                id += expr[i++];
            }
            tokens.push({ type: TOKEN.IDENT, value: id.toLowerCase() });
            continue;
        }

        // Operators
        if ('+-*/^'.includes(ch)) {
            tokens.push({ type: TOKEN.OP, value: ch });
            i++;
            continue;
        }

        // Parentheses
        if (ch === '(') { tokens.push({ type: TOKEN.LPAREN }); i++; continue; }
        if (ch === ')') { tokens.push({ type: TOKEN.RPAREN }); i++; continue; }

        // Comma
        if (ch === ',') { tokens.push({ type: TOKEN.COMMA }); i++; continue; }

        // Pipe for absolute value |...|
        if (ch === '|') { tokens.push({ type: TOKEN.PIPE }); i++; continue; }

        throw new Error(`Unexpected character: '${ch}' at position ${i}`);
    }

    tokens.push({ type: TOKEN.EOF });
    return tokens;
}

// ─── Parser → AST ────────────────────────────────────────────

/**
 * Recursive descent parser with operator precedence:
 *   Level 0: + -  (additive)
 *   Level 1: * /  (multiplicative, including implicit multiply: 2z, zc)
 *   Level 2: ^    (exponentiation, right-associative)
 *   Level 3: unary - and +
 *   Level 4: function calls, atoms
 */
class Parser {
    constructor(tokens) {
        this.tokens = tokens;
        this.pos = 0;
    }

    peek() { return this.tokens[this.pos]; }
    advance() { return this.tokens[this.pos++]; }

    expect(type) {
        const tok = this.advance();
        if (tok.type !== type) {
            throw new Error(`Expected ${type}, got ${tok.type}`);
        }
        return tok;
    }

    parse() {
        const ast = this.parseAdditive();
        if (this.peek().type !== TOKEN.EOF) {
            throw new Error(`Unexpected token: ${this.peek().value || this.peek().type}`);
        }
        return ast;
    }

    // Addition and subtraction
    parseAdditive() {
        let left = this.parseMultiplicative();
        while (this.peek().type === TOKEN.OP && (this.peek().value === '+' || this.peek().value === '-')) {
            const op = this.advance().value;
            const right = this.parseMultiplicative();
            left = { type: 'binop', op, left, right };
        }
        return left;
    }

    // Multiplication, division, and implicit multiplication
    parseMultiplicative() {
        let left = this.parseExponent();

        while (true) {
            const tok = this.peek();
            if (tok.type === TOKEN.OP && (tok.value === '*' || tok.value === '/')) {
                const op = this.advance().value;
                const right = this.parseExponent();
                left = { type: 'binop', op, left, right };
            }
            // Implicit multiplication: 2z, 2(z+c), z·c, sin(z)z
            else if (
                tok.type === TOKEN.NUMBER ||
                tok.type === TOKEN.IDENT ||
                tok.type === TOKEN.LPAREN ||
                tok.type === TOKEN.PIPE
            ) {
                const right = this.parseExponent();
                left = { type: 'binop', op: '*', left, right };
            } else {
                break;
            }
        }
        return left;
    }

    // Exponentiation (right-associative)
    parseExponent() {
        let base = this.parseUnary();
        if (this.peek().type === TOKEN.OP && this.peek().value === '^') {
            this.advance();
            const exp = this.parseUnary(); // right-associative
            return { type: 'binop', op: '^', left: base, right: exp };
        }
        return base;
    }

    // Unary minus/plus
    parseUnary() {
        const tok = this.peek();
        if (tok.type === TOKEN.OP && tok.value === '-') {
            this.advance();
            const operand = this.parseUnary();
            return { type: 'unary', op: '-', operand };
        }
        if (tok.type === TOKEN.OP && tok.value === '+') {
            this.advance();
            return this.parseUnary();
        }
        return this.parseAtom();
    }

    // Atoms: numbers, identifiers, function calls, parenthesized expressions, |abs|
    parseAtom() {
        const tok = this.peek();

        // Number literal
        if (tok.type === TOKEN.NUMBER) {
            this.advance();
            return { type: 'number', value: tok.value };
        }

        // Absolute value |expr|
        if (tok.type === TOKEN.PIPE) {
            this.advance();
            const expr = this.parseAdditive();
            this.expect(TOKEN.PIPE);
            return { type: 'call', name: 'abs', args: [expr] };
        }

        // Parenthesized expression
        if (tok.type === TOKEN.LPAREN) {
            this.advance();
            const expr = this.parseAdditive();
            this.expect(TOKEN.RPAREN);
            return expr;
        }

        // Identifier or function call
        if (tok.type === TOKEN.IDENT) {
            this.advance();
            const name = tok.value;

            // Function call: sin(...), cos(...), exp(...), abs(...)
            if (this.peek().type === TOKEN.LPAREN &&
                ['sin', 'cos', 'exp', 'abs', 'log', 'sqrt', 'conj'].includes(name)) {
                this.advance(); // consume (
                const args = [this.parseAdditive()];
                while (this.peek().type === TOKEN.COMMA) {
                    this.advance();
                    args.push(this.parseAdditive());
                }
                this.expect(TOKEN.RPAREN);
                return { type: 'call', name, args };
            }

            // Known constants and variables
            return { type: 'ident', name };
        }

        throw new Error(`Unexpected token: ${tok.type} (${tok.value || ''})`);
    }
}

// ─── Code Generator ──────────────────────────────────────────

/**
 * Generates a JavaScript code string from an AST node.
 * The code uses complexMath functions and operates on [re, im] arrays.
 */
function generateCode(node) {
    switch (node.type) {
        case 'number':
            return `[${node.value}, 0]`;

        case 'ident':
            switch (node.name) {
                case 'z': return 'z';
                case 'c': return 'c';
                case 'i': return '[0, 1]';
                case 'pi': return `[${Math.PI}, 0]`;
                case 'e': return `[${Math.E}, 0]`;
                case 'd': return '[params.d || 2, 0]';
                case 'p': return '[params.p || 0, 0]';
                default:
                    throw new Error(`Unknown variable: ${node.name}`);
            }

        case 'binop': {
            const l = generateCode(node.left);
            const r = generateCode(node.right);

            switch (node.op) {
                case '+': return `cAdd(${l}, ${r})`;
                case '-': return `cSub(${l}, ${r})`;
                case '*': return `cMul(${l}, ${r})`;
                case '/': return `cDiv(${l}, ${r})`;
                case '^':
                    // If exponent is a plain number, use cPow for performance
                    if (node.right.type === 'number') {
                        return `cPow(${l}, ${node.right.value})`;
                    }
                    // If exponent is 'd' parameter, also use cPow
                    if (node.right.type === 'ident' && node.right.name === 'd') {
                        return `cPow(${l}, params.d || 2)`;
                    }
                    // Complex exponent
                    return `cPowComplex(${l}, ${r})`;
                default:
                    throw new Error(`Unknown operator: ${node.op}`);
            }
        }

        case 'unary':
            if (node.op === '-') return `cNeg(${generateCode(node.operand)})`;
            throw new Error(`Unknown unary operator: ${node.op}`);

        case 'call': {
            const arg = generateCode(node.args[0]);
            switch (node.name) {
                case 'sin': return `cSin(${arg})`;
                case 'cos': return `cCos(${arg})`;
                case 'exp': return `cExp(${arg})`;
                case 'abs': return `[cAbs(${arg}), 0]`;
                case 'log': return `cLog(${arg})`;
                case 'conj': return `cConj(${arg})`;
                case 'sqrt': return `cPow(${arg}, 0.5)`;
                default:
                    throw new Error(`Unknown function: ${node.name}`);
            }
        }

        default:
            throw new Error(`Unknown AST node: ${node.type}`);
    }
}

// ─── Public API ──────────────────────────────────────────────

/**
 * Parse a mathematical expression and compile it into a fractal iteration function.
 * 
 * @param {string} expression — e.g. "z^3 + c", "sin(z) + c", "z^2 + sin(z) + c"
 * @returns {Function} — (zr, zi, cr, ci, params) => [newZr, newZi]
 * @throws {Error} — if the expression is invalid
 * 
 * Example:
 *   const fn = parseFormula("z^3 + c");
 *   const [newZr, newZi] = fn(0.5, 0.3, -0.1, 0.7, { d: 3 });
 */
/**
 * Initialize the parser. Call once before using parseFormulaSync.
 * (All math functions are now statically imported, so this is a no-op
 * kept for API compatibility.)
 */
export async function initParser() {
    // Static imports are already resolved; nothing to do.
}

/**
 * Parse a mathematical expression and compile it into a fractal iteration function.
 * 
 * @param {string} expression — e.g. "z^3 + c", "sin(z) + c"
 * @returns {Function} — (zr, zi, cr, ci, params) => [newZr, newZi]
 */
export function parseFormulaSync(expression) {
    if (!expression || !expression.trim()) {
        throw new Error('Empty expression');
    }

    const tokens = tokenize(expression.trim());
    const parser = new Parser(tokens);
    const ast = parser.parse();
    const code = generateCode(ast);

    const fnBody = `
        const z = [zr, zi];
        const c = [cr, ci];
        const result = ${code};
        return result;
    `;

    try {
        const fn = new Function(
            'cAdd', 'cSub', 'cMul', 'cDiv', 'cPow', 'cPowComplex',
            'cSin', 'cCos', 'cExp', 'cAbs', 'cNeg', 'cLog', 'cConj', 'cScale',
            `return function customFormula(zr, zi, cr, ci, params) { ${fnBody} };`
        )(cAdd, cSub, cMul, cDiv, cPow, cPowComplex,
            cSin, cCos, cExp, cAbs, cNeg, cLog, cConj, cScale
        );
        return fn;
    } catch (e) {
        throw new Error(`Failed to compile formula: ${e.message}`);
    }
}

/**
 * Validate an expression without compiling it.
 * Returns { valid: true } or { valid: false, error: string }
 */
export function validateExpression(expression) {
    try {
        const tokens = tokenize(expression.trim());
        const parser = new Parser(tokens);
        parser.parse();
        return { valid: true };
    } catch (e) {
        return { valid: false, error: e.message };
    }
}

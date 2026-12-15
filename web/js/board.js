/**
 * Board rendering: squares, pieces, highlights and the recommendation arrows.
 *
 * The board owns no analysis state. It draws a FEN and a list of arrows, and reports
 * the move the user tried to play. Square handlers read the square name from the DOM
 * at event time, so flipping the board never leaves a handler pointing at the old
 * square.
 */
const FILES = 'abcdefgh';
const GLYPHS = { k: '\u265A', q: '\u265B', r: '\u265C', b: '\u265D', n: '\u265E', p: '\u265F' };

export function squareName(file, rank) {
  return `${FILES[file]}${rank + 1}`;
}

/** a1 is dark, h1 light; the parity of file + rank decides it. */
export function isDarkSquare(name) {
  return (FILES.indexOf(name[0]) + Number(name[1])) % 2 === 1;
}

export function parsePlacement(fen) {
  const board = new Map();
  const rows = String(fen).trim().split(/\s+/)[0].split('/');
  for (let row = 0; row < 8; row += 1) {
    let file = 0;
    for (const symbol of rows[row] ?? '') {
      if (symbol >= '1' && symbol <= '8') {
        file += Number(symbol);
      } else {
        board.set(squareName(file, 7 - row), {
          color: symbol === symbol.toUpperCase() ? 'w' : 'b',
          type: symbol.toLowerCase(),
        });
        file += 1;
      }
    }
  }
  return board;
}

export class Board {
  constructor(root, { onMove = () => {}, onSelect = () => {} } = {}) {
    this.root = root;
    this.onMove = onMove;
    this.onSelect = onSelect;
    this.fen = '8/8/8/8/8/8/8/8 w - - 0 1';
    this.orientation = 'w';
    this.selected = null;
    this.legalTargets = new Map();
    this.arrows = [];
    this.lastMove = null;
    this.checkSquare = null;
    this.interactive = true;
    this.drag = null;
    this.suppressClick = false;

    root.classList.add('board');
    root.innerHTML = `
      <div class="board-squares" role="grid" aria-label="Papan catur"></div>
      <svg class="board-arrows" viewBox="0 0 8 8" preserveAspectRatio="none" aria-hidden="true">
        <g class="arrow-layer"></g>
      </svg>
    `;
    this.squaresEl = root.querySelector('.board-squares');
    this.arrowLayer = root.querySelector('.arrow-layer');

    this.squareEls = new Map();
    this.squaresEl.style.gridTemplateColumns = 'repeat(8, 1fr)';
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'square';
        el.setAttribute('role', 'gridcell');
        el.addEventListener('click', () => {
          if (this.suppressClick) return;
          this._click(el.dataset.square);
        });
        el.addEventListener('pointerdown', (event) => this._pointerDown(event, el));
        this.squaresEl.append(el);
      }
    }
    document.addEventListener('pointermove', (event) => this._pointerMove(event));
    document.addEventListener('pointerup', () => this._pointerUp());
    this.render();
  }

  setInteractive(interactive) {
    this.interactive = interactive;
  }

  setFen(fen) {
    this.fen = fen;
    this.render();
  }

  setOrientation(color) {
    if (color === this.orientation) return;
    this.orientation = color;
    this.render();
  }

  setArrows(arrows) {
    this.arrows = arrows ?? [];
    this.renderArrows();
  }

  setLastMove(from, to) {
    this.lastMove = from && to ? { from, to } : null;
    this.render();
  }

  setCheckSquare(square) {
    this.checkSquare = square;
    this.render();
  }

  setLegalTargets(targets) {
    this.legalTargets = new Map(targets);
    this.render();
  }

  clearSelection() {
    if (!this.selected && this.legalTargets.size === 0) return;
    this.selected = null;
    this.legalTargets = new Map();
    this.render();
  }

  _coords(name) {
    return { file: FILES.indexOf(name[0]), rank: Number(name[1]) - 1 };
  }

  _screen(name) {
    const { file, rank } = this._coords(name);
    return this.orientation === 'w' ? { col: file, row: 7 - rank } : { col: 7 - file, row: rank };
  }

  _click(name) {
    if (!this.interactive || !name) return;
    if (this.selected && this.legalTargets.has(name)) {
      const move = this.legalTargets.get(name);
      this.selected = null;
      this.legalTargets = new Map();
      this.onMove(move.lan);
      return;
    }
    if (this.selected === name) {
      this.clearSelection();
      this.onSelect(null);
      return;
    }
    this._select(name);
  }

  _select(name) {
    const piece = parsePlacement(this.fen).get(name);
    if (!piece) {
      this.clearSelection();
      this.onSelect(null);
      return;
    }
    this.selected = name;
    this.onSelect(name);
    this.render();
  }

  _pointerDown(event, el) {
    if (!this.interactive) return;
    const name = el.dataset.square;
    if (!parsePlacement(this.fen).get(name)) return;
    event.preventDefault();
    this.drag = { from: name, hover: null };
    this._select(name);
  }

  _pointerMove(event) {
    if (!this.drag) return;
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const square = target && target.closest ? target.closest('.square') : null;
    const name = square ? square.dataset.square : null;
    if (this.drag.hover === name) return;
    if (this.drag.hover) this.squareEls.get(this.drag.hover)?.classList.remove('drag-over');
    this.drag.hover = name;
    if (name) this.squareEls.get(name)?.classList.add('drag-over');
  }

  _pointerUp() {
    if (!this.drag) return;
    const { from, hover } = this.drag;
    this.drag = null;
    for (const el of this.squareEls.values()) el.classList.remove('drag-over');
    if (hover && hover !== from && this.legalTargets.has(hover)) {
      const move = this.legalTargets.get(hover);
      this.selected = null;
      this.legalTargets = new Map();
      this.suppressClick = true;
      setTimeout(() => {
        this.suppressClick = false;
      }, 0);
      this.onMove(move.lan);
    }
  }

  render() {
    const pieces = parsePlacement(this.fen);
    let index = 0;
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const file = this.orientation === 'w' ? col : 7 - col;
        const rank = this.orientation === 'w' ? 7 - row : row;
        const name = squareName(file, rank);
        const el = this.squaresEl.children[index];
        index += 1;
        const piece = pieces.get(name);
        const classes = ['square', isDarkSquare(name) ? 'dark' : 'light'];
        if (this.selected === name) classes.push('selected');
        if (this.legalTargets.has(name)) classes.push(piece ? 'target-capture' : 'target');
        if (this.lastMove && (this.lastMove.from === name || this.lastMove.to === name)) classes.push('last-move');
        if (this.checkSquare === name) classes.push('in-check');
        el.className = classes.join(' ');
        el.dataset.square = name;
        el.setAttribute('aria-label', name);
        el.innerHTML = piece
          ? `<span class="piece ${piece.color}" aria-hidden="true">${GLYPHS[piece.type]}</span>`
          : '';
      }
    }
    this.renderArrows();
  }

  _arrowPath(from, to, width) {
    const tail = 0.06;
    const head = Math.min(0.34, Math.max(0.22, width * 3.1));
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy) || 1;
    const ux = dx / length;
    const uy = dy / length;
    const px = -uy;
    const py = ux;
    const start = { x: from.x + ux * tail, y: from.y + uy * tail };
    const tip = { x: to.x - ux * tail, y: to.y - uy * tail };
    const base = { x: tip.x - ux * head, y: tip.y - uy * head };
    const half = Math.max(0.1, width * 1.7);
    const left = { x: base.x + px * half, y: base.y + py * half };
    const right = { x: base.x - px * half, y: base.y - py * half };
    return {
      shaft: { x1: start.x, y1: start.y, x2: base.x, y2: base.y },
      head: `${tip.x.toFixed(3)},${tip.y.toFixed(3)} ${left.x.toFixed(3)},${left.y.toFixed(3)} ${right.x.toFixed(3)},${right.y.toFixed(3)}`,
    };
  }

  renderArrows() {
    const groups = [];
    for (const arrow of this.arrows) {
      const fromScreen = this._screen(arrow.move.slice(0, 2));
      const toScreen = this._screen(arrow.move.slice(2, 4));
      const from = { x: fromScreen.col + 0.5, y: fromScreen.row + 0.5 };
      const to = { x: toScreen.col + 0.5, y: toScreen.row + 0.5 };
      const width = arrow.best ? 0.055 : 0.038;
      const geometry = this._arrowPath(from, to, width);
      const color = arrow.best ? 'var(--arrow-best)' : 'var(--arrow-alt)';
      const opacity = arrow.best ? 0.92 : 0.6;
      groups.push(
        `<g class="arrow ${arrow.best ? 'best' : 'alt'}" opacity="${opacity}">` +
          `<line x1="${geometry.shaft.x1}" y1="${geometry.shaft.y1}" x2="${geometry.shaft.x2}" y2="${geometry.shaft.y2}" stroke="${color}" stroke-width="${width}" stroke-linecap="butt" />` +
          `<polygon points="${geometry.head}" fill="${color}" />` +
          '</g>',
      );
      let previous = arrow.move.slice(2, 4);
      for (const uci of arrow.continuation ?? []) {
        const a = this._screen(previous);
        const b = this._screen(uci.slice(2, 4));
        const trail = this._arrowPath(
          { x: a.col + 0.5, y: a.row + 0.5 },
          { x: b.col + 0.5, y: b.row + 0.5 },
          width * 0.5,
        );
        groups.push(
          `<g class="arrow trail" opacity="0.26">` +
            `<line x1="${trail.shaft.x1}" y1="${trail.shaft.y1}" x2="${trail.shaft.x2}" y2="${trail.shaft.y2}" stroke="${color}" stroke-width="${width * 0.5}" stroke-dasharray="0.09 0.07" stroke-linecap="butt" />` +
            `<polygon points="${trail.head}" fill="${color}" />` +
            '</g>',
        );
        previous = uci.slice(2, 4);
      }
    }
    this.arrowLayer.innerHTML = groups.join('');
  }
}

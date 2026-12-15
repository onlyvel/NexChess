/**
 * The analysis window: a compact or expanded panel that can be dragged around the page.
 *
 * On Android the equivalent window floats over other apps. A web app cannot draw over
 * other applications, so here it is a floating panel inside NexChess itself: it keeps
 * the same content (best move, evaluation, depth, mate, the verdict for the move just
 * played, and the threats in the position) and the same compact/expanded modes.
 */
import { Board } from './board.js';
import {
  MOVE_QUALITY_LABELS,
  RUN_STATUS,
  RUN_STATUS_LABELS,
  VERDICT_LABELS,
  materialText,
} from './analysis.js';

const SQUARE_NAMES = { p: 'Pion', n: 'Kuda', b: 'Uskup', r: 'Benteng', q: 'Menteri' };

export class FloatingPanel {
  constructor({ root, onClose = () => {}, onReset = () => {} } = {}) {
    this.root = root;
    this.onClose = onClose;
    this.onReset = onReset;
    this.mode = 'compact';
    this.model = null;
    this.offset = { x: 0, y: 0 };
    this.dragState = null;

    root.innerHTML = `
      <header class="float-head">
        <span class="float-grip" aria-hidden="true">⠿</span>
        <span class="float-title">Analisis</span>
        <span class="float-status" data-field="status">Dijeda</span>
        <span class="float-spacer"></span>
        <button type="button" class="float-btn" data-action="reset" title="Kembalikan posisi panel">⌖</button>
        <button type="button" class="float-btn" data-action="mode" title="Ubah ukuran panel">⤢</button>
        <button type="button" class="float-btn" data-action="close" title="Sembunyikan panel">✕</button>
      </header>
      <div class="float-body">
        <div class="float-eval">
          <div class="eval-bar" aria-hidden="true"><span class="eval-white"></span></div>
          <div class="float-numbers">
            <span class="float-score" data-field="score">–</span>
            <span class="float-depth" data-field="depth"></span>
          </div>
        </div>
        <p class="float-verdict" data-field="verdict"></p>
        <dl class="float-grid">
          <dt>Langkah terbaik</dt><dd data-field="best">–</dd>
          <dt>Langkah terakhir</dt><dd data-field="last">–</dd>
          <dt>Mate</dt><dd data-field="mate">–</dd>
        </dl>
        <div class="float-lines" data-field="lines"></div>
        <section class="float-section" data-field="threats-block">
          <h4>Ancaman</h4>
          <div class="threat-list" data-field="threats"></div>
        </section>
        <section class="float-section" data-field="vulnerable-block">
          <h4>Rawan setelah langkah terbaik</h4>
          <div class="threat-list" data-field="vulnerable"></div>
        </section>
        <div class="float-board" data-field="board"></div>
      </div>
    `;

    this.fields = {};
    for (const el of root.querySelectorAll('[data-field]')) this.fields[el.dataset.field] = el;
    this.board = new Board(this.fields.board, {});
    this.board.setInteractive(false);
    this.fields.board.classList.add('mini');

    root.addEventListener('click', (event) => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      if (action === 'close') this.onClose();
      else if (action === 'mode') this.setMode(this.mode === 'compact' ? 'expanded' : 'compact');
      else if (action === 'reset') this.resetPosition();
    });

    const head = root.querySelector('.float-head');
    head.addEventListener('pointerdown', (event) => {
      if (event.target.closest('button')) return;
      event.preventDefault();
      const rect = root.getBoundingClientRect();
      this.dragState = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      head.setPointerCapture(event.pointerId);
    });
    head.addEventListener('pointermove', (event) => {
      if (!this.dragState) return;
      const parent = root.offsetParent ?? document.body;
      const bounds = parent.getBoundingClientRect();
      const x = Math.min(Math.max(0, event.clientX - bounds.left - this.dragState.dx), Math.max(0, bounds.width - 180));
      const y = Math.min(Math.max(0, event.clientY - bounds.top - this.dragState.dy), Math.max(0, bounds.height - 48));
      this.offset = { x, y };
      this.applyPosition();
    });
    const endDrag = () => {
      this.dragState = null;
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);

    this.setMode('compact');
  }

  setMode(mode) {
    this.mode = mode;
    this.root.dataset.mode = mode;
  }

  resetPosition() {
    this.offset = { x: 0, y: 0 };
    this.applyPosition();
    this.onReset();
  }

  applyPosition() {
    this.root.style.left = `${this.offset.x}px`;
    this.root.style.top = `${this.offset.y}px`;
  }

  show() {
    this.root.hidden = false;
  }

  hide() {
    this.root.hidden = true;
  }

  get visible() {
    return !this.root.hidden;
  }

  update(model) {
    this.model = model;
    if (!model) return;
    const f = this.fields;
    f.status.textContent = RUN_STATUS_LABELS[model.status] ?? model.status;
    f.status.dataset.status = model.status;
    f.score.textContent = model.evalText ?? '–';
    f.depth.textContent = model.depth ? `kedalaman ${model.depth}` : '';
    f.verdict.textContent = VERDICT_LABELS[model.verdict] ?? '';
    f.best.textContent = model.bestMoveSan ?? '–';
    f.last.textContent = model.lastMove
      ? `${model.lastMove.san} · ${MOVE_QUALITY_LABELS[model.lastMove.quality] ?? model.lastMove.quality}`
      : '–';
    f.mate.textContent = model.mateIn === null || model.mateIn === undefined ? '–' : `M${Math.abs(model.mateIn)} ${model.mateIn > 0 ? 'Putih' : 'Hitam'}`;
    const share = model.whiteShare;
    this.root.querySelector('.eval-white').style.height = `${share === null || share === undefined ? 50 : share * 100}%`;

    f.lines.innerHTML = model.lines.length
      ? model.lines
          .map(
            (line) =>
              `<div class="float-line"><span class="rank">${line.rank}</span><span class="score">${line.evalText ?? '–'}</span><span class="pv">${line.san.join(' ')}</span></div>`,
          )
          .join('')
      : '<p class="muted">Belum ada hasil.</p>';

    f.threats.innerHTML = this.threatHtml(model.threats, model.vulnerableAfterBest);
    f.vulnerable.textContent = '';

    if (this.mode === 'expanded') {
      this.board.setFen(model.position);
      this.board.setArrows(model.arrows);
    } else {
      this.board.setFen(model.position);
      this.board.setArrows([]);
    }
    this.root.dataset.status = model.status;
    if (model.status === RUN_STATUS.ERROR && model.error) f.verdict.textContent = model.error;
  }

  threatHtml(threats, vulnerable) {
    const parts = [];
    if (vulnerable && vulnerable.length) {
      parts.push(
        `<p class="threat-group"><strong>Jika langkah terbaik dimainkan:</strong> ${vulnerable
          .map((piece) => `${SQUARE_NAMES[piece.piece.type] ?? 'bidak'} di ${piece.square}`)
          .join(', ')}</p>`,
      );
    }
    if (!threats) {
      parts.push('<p class="muted">Belum dihitung.</p>');
      return parts.join('');
    }
    if (threats.kingInCheck) {
      parts.push(`<p class="threat-group danger"><strong>Raja diserang</strong> oleh ${threats.kingAttackers.join(', ')}.</p>`);
    }
    const losing = threats.underAttack.filter((piece) => piece.profitable);
    if (losing.length) {
      parts.push(
        `<ul class="threat-items">${losing
          .map(
            (piece) =>
              `<li><span class="threat-loss">${materialText(piece.expectedGain)}</span> ${SQUARE_NAMES[piece.piece.type] ?? 'Bidak'} di <strong>${piece.square}</strong>${
                piece.attackers.length ? ` (diserang ${piece.attackers.join(', ')})` : ''
              }${piece.hanging ? ' — tidak bisa dibalas' : ` — bisa dibalas, untung ${materialText(piece.expectedGain)}`}</li>`,
          )
          .join('')}</ul>`,
      );
    }
    const replies = threats.dangerousReplies ?? [];
    if (replies.length) {
      parts.push(
        `<ul class="threat-items">${replies
          .map((reply) => `<li>Ancaman berikutnya: <strong>${reply.san}</strong> menyerang ${reply.targets.join(', ')} (${materialText(reply.gain)})</li>`)
          .join('')}</ul>`,
      );
    }
    if (parts.length === 0) parts.push('<p class="muted">Tidak ada ancaman material yang terbaca.</p>');
    return parts.join('');
  }
}

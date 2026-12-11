// A flip-top disk box: 5¼-inch disks standing in their paper sleeves under a smoked lid. The disks in front of the one you
// are looking at lean forward against the front of the box, the rest lean back, and you see the label in the gap.
// entries: { id, title, sub, color, disk (once made), make() } — the box only shows them; the page decides what a pick does.
export function makeBox(root, { onSelect = null } = {}) {
  const B = { entries: [], cur: 0 };
  root.innerHTML = '<div class="dbscene"><div class="dbworld"><div class="dbfloor"></div><div class="dbwall back"></div><div class="dblid"><i></i></div><div class="dbwall left"></div><div class="dbwall right"></div><div class="dbdisks"></div><div class="dbwall front"><b></b></div></div><div class="dbempty" hidden>The box is empty.</div></div>';
  const world = root.querySelector('.dbworld'), holder = root.querySelector('.dbdisks'), scene = root.querySelector('.dbscene');
  const DEPTH = 250, GAP = 11;
  for (const [sel, css] of [['.dbfloor', `height:${DEPTH}px`], ['.dbwall.back', `transform:translateZ(${-DEPTH}px)`], ['.dbwall.left', `width:${DEPTH}px`], ['.dbwall.right', `width:${DEPTH}px`], ['.dblid', `transform:translateZ(${-DEPTH}px) rotateX(24deg)`]]) world.querySelector(sel).style.cssText += css;
  B.render = () => {
    const n = B.entries.length; B.cur = Math.max(0, Math.min(n - 1, B.cur));
    root.querySelector('.dbempty').hidden = n > 0;
    // one element per entry, kept between renders so the flip animates
    const have = new Map([...holder.children].map(el => [el.dataset.id, el]));
    B.entries.forEach((e, k) => {
      let el = have.get(e.id);
      if (!el) {
        el = document.createElement('div'); el.className = 'fd'; el.dataset.id = e.id;
        el.innerHTML = '<div class="fdjacket"><div class="fdlabel"><u></u><b></b><span></span></div><div class="fdnotch"></div><div class="fdhub"></div></div><div class="fdsleeve"></div>';
        el.addEventListener('click', () => { const i = B.entries.findIndex(x => x.id === e.id); if (i >= 0) B.select(i); });
        holder.appendChild(el);
      }
      have.delete(e.id);
      el.querySelector('.fdlabel b').textContent = e.title; el.querySelector('.fdlabel span').textContent = e.sub || ''; el.querySelector('.fdlabel u').style.background = e.color || '#c33';
      el.classList.toggle('prot', !!(e.disk && e.disk.writeProtect)); el.classList.toggle('cur', k === B.cur); el.classList.toggle('fwd', k < B.cur);
      // in front of the current disk: packed at the front, leaning forward; the rest packed at the back, leaning back
      const z = k < B.cur ? -58 - k * GAP : -(DEPTH - 22) + (n - 1 - k) * GAP;
      el.style.transform = `translateZ(${z}px) rotateX(${k < B.cur ? -22 : 15}deg)`;
    });
    for (const el of have.values()) el.remove();
    if (onSelect) onSelect(B.entries[B.cur] || null);
  };
  B.select = i => { B.cur = i; B.render(); };
  B.flip = d => B.select(B.cur + d);
  B.current = () => B.entries[B.cur] || null;
  B.add = (e, front = true) => { if (front) { B.entries.unshift(e); B.cur = 0; } else B.entries.push(e); B.render(); };
  B.take = e => { const i = B.entries.indexOf(e); if (i >= 0) B.entries.splice(i, 1); B.render(); };
  let acc = 0;
  scene.addEventListener('wheel', ev => { ev.preventDefault(); acc += ev.deltaY; if (Math.abs(acc) > 40) { B.flip(acc > 0 ? 1 : -1); acc = 0; } }, { passive: false });
  return B;
}

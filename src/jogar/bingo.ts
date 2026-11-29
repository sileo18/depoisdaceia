import { dados, icone, esc, ler, gravar, anunciar, confirmar } from "./comum";

type Pool = { nome: string; icone: string }[];
type Bingo = Record<"natal" | "virada", { pool: Pool; cartelas: number[][] }>;

export default async function (tela: HTMLElement) {
  const b = await dados<Bingo>("bingo");
  let modo = ler<"natal" | "virada">("bingo_modo", "natal");
  let voz = ler<boolean>("bingo_voz", false);
  const temVoz = "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  const falar = (txt: string) => {
    if (!temVoz) return;
    try {
      const u = new SpeechSynthesisUtterance(txt);
      u.lang = "pt-BR";
      const v = speechSynthesis.getVoices().find((x) => /^pt[-_]BR/i.test(x.lang)) || speechSynthesis.getVoices().find((x) => /^pt/i.test(x.lang));
      if (v) u.voice = v;
      u.rate = 0.95; u.volume = 1;
      if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(() => speechSynthesis.speak(u), 120); }
      else { speechSynthesis.resume(); speechSynthesis.speak(u); }
    } catch { /* sem voz */ }
  };
  const sorteadas = () => ler<number[]>(`bingo_${modo}`, []);

  tela.innerHTML = `
    <div class="chips" role="group" aria-label="Qual bingo">
      <button type="button" data-modo="natal">Bingo de Natal</button>
      <button type="button" data-modo="virada">Bingo da Virada</button>
    </div>
    <div class="sorteada" aria-live="polite"></div>
    <button type="button" class="btn grande" data-sortear>Sortear</button>
    <div class="fila" style="margin-top:14px">
      <button type="button" class="btn" data-desfazer>Desfazer</button>
      <button type="button" class="btn" data-recomecar>Recomeçar</button>
      <button type="button" class="btn" data-voz aria-pressed="false">Ler em voz alta</button>
    </div>
    <p class="aviso-voz" hidden style="margin-top:10px;font-size:.95rem;opacity:.8"></p>
    <h2 class="mt-6 text-[1.3rem]" style="margin-top:24px">Já saíram</h2>
    <ul class="historico"></ul>`;

  const caixa = tela.querySelector<HTMLElement>(".sorteada")!;
  const hist = tela.querySelector<HTMLElement>(".historico")!;
  const btnSortear = tela.querySelector<HTMLButtonElement>("[data-sortear]")!;
  const btnVoz = tela.querySelector<HTMLButtonElement>("[data-voz]")!;

  const aviso = tela.querySelector<HTMLElement>(".aviso-voz")!;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  const dica = ios
    ? "Não ouviu nada? No iPhone, desligue o botão lateral de silencioso (sem a faixa laranja) e suba o volume."
    : android
    ? "Não ouviu nada? No Android, suba o volume de mídia e confira se o celular tem voz em português (Configurações → Saída de texto para voz)."
    : "Não ouviu nada? Confira o volume do aparelho.";

  async function desenhar() {
    document.body.classList.toggle("virada-on", modo === "virada");
    tela.querySelectorAll<HTMLButtonElement>("[data-modo]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.modo === modo)));
    btnVoz.setAttribute("aria-pressed", String(voz));
    btnVoz.textContent = !temVoz ? "Voz indisponível neste navegador" : voz ? "Voz ligada ✓" : "Ler em voz alta";
    btnVoz.disabled = !temVoz;
    aviso.hidden = !(temVoz && voz); aviso.textContent = dica;
    const pool = b[modo].pool, s = sorteadas();
    btnSortear.disabled = s.length >= pool.length;
    if (!s.length) {
      caixa.innerHTML = `<p class="nome" style="font-size:1.6rem">Toque em Sortear</p><p class="cont">${pool.length} fichas no pote</p>`;
    } else {
      const f = pool[s[s.length - 1]];
      caixa.innerHTML = `<div class="ic">${await icone(f.icone)}</div><p class="nome">${esc(f.nome)}</p><p class="cont">${s.length} de ${pool.length} fichas</p>`;
    }
    const itens = await Promise.all([...s].reverse().map(async (i) => `<li>${await icone(pool[i].icone)}<span>${esc(pool[i].nome)}</span></li>`));
    hist.innerHTML = itens.join("") || `<li style="grid-column:1/-1">Nenhuma ficha ainda.</li>`;
  }

  tela.querySelectorAll<HTMLButtonElement>("[data-modo]").forEach((x) => x.addEventListener("click", () => { modo = x.dataset.modo as any; gravar("bingo_modo", modo); desenhar(); }));
  btnSortear.addEventListener("click", () => {
    const pool = b[modo].pool, s = sorteadas();
    const resto = pool.map((_, i) => i).filter((i) => !s.includes(i));
    if (!resto.length) return;
    const i = resto[Math.floor(Math.random() * resto.length)];
    s.push(i); gravar(`bingo_${modo}`, s);
    anunciar(pool[i].nome);
    if (voz) falar(pool[i].nome);
    desenhar();
  });
  tela.querySelector<HTMLButtonElement>("[data-desfazer]")!.addEventListener("click", () => { const s = sorteadas(); s.pop(); gravar(`bingo_${modo}`, s); desenhar(); });
  confirmar(tela.querySelector<HTMLButtonElement>("[data-recomecar]")!, () => { gravar(`bingo_${modo}`, []); desenhar(); anunciar("Bingo recomeçado"); });
  btnVoz.addEventListener("click", () => {
    voz = !voz; gravar("bingo_voz", voz);
    if (voz) { const s = sorteadas(); falar(s.length ? b[modo].pool[s[s.length - 1]].nome : "Voz ligada"); } else if (temVoz) speechSynthesis.cancel();
    desenhar();
  });
  if (temVoz) speechSynthesis.getVoices();
  await desenhar();
  return () => document.body.classList.remove("virada-on");
}

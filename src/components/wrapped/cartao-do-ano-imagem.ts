/*
 * A imagem do cartão final da Retrospectiva do ano (03/12/2026).
 *
 * O "Postar no mural" mandava só um texto com emojis. Agora vai o próprio cartão, como imagem. O
 * cartão da tela é HTML animado (e escala com a janela), então a imagem é desenhada à parte, num
 * canvas, num tamanho fixo: sai igual em qualquer tela, sem biblioteca de captura e sem depender
 * da animação ter acabado. As medidas abaixo são as do cartão da tela no tamanho "md" (640 px de
 * largura), multiplicadas por `K`.
 *
 * Este arquivo não importa React nem toca o DOM ao carregar: a geometria dos anéis e as medidas
 * são funções puras (testáveis no Node). Só `desenharCartao` usa canvas.
 */

export const CORES = {
  mata: "#143D31",
  folha: "#1E5E47",
  ouro: "#E3B54E",
  creme: "#F5EFE0",
  ipe: "#5E2E7A",
  terra: "#9C4A2A",
  eucalipto: "#155B57",
  noite: "#14213A",
  tinta: "#0D241C",
} as const;

export const SORA = "'Sora Variable', 'Sora', system-ui, sans-serif";
export const MANROPE = "'Manrope Variable', 'Manrope', system-ui, sans-serif";

/* ————————————————— Anéis ————————————————— */

/** Um anel de árvore: um círculo levemente torto, sempre o mesmo para o mesmo índice. */
export function caminhoDoAnel(r: number, semente: number): string {
  const pts: string[] = [];
  const passos = 90;
  for (let i = 0; i <= passos; i++) {
    const a = (i / passos) * Math.PI * 2;
    const k =
      1 +
      0.028 * Math.sin(3 * a + semente * 1.7) +
      0.016 * Math.sin(7 * a + semente * 0.9) +
      0.01 * Math.sin(11 * a + semente);
    pts.push(`${(Math.cos(a) * r * k).toFixed(2)} ${(Math.sin(a) * r * k).toFixed(2)}`);
  }
  return `M ${pts.join(" L ")} Z`;
}

export type AnelDoAno = { m: number; r: number; g: number; n: number };

/** Raio e grossura de cada anel (um por mês, mais grosso quanto mais tarefas). Vale na tela e na imagem. */
export function geometriaDosAneis(
  meses: number[],
  porMes: number[],
): { max: number; aneis: AnelDoAno[] } {
  const max = Math.max(1, ...meses.map((m) => porMes[m]!));
  const grossuras = meses.map((m) => 3 + 13 * (porMes[m]! / max));
  const total = grossuras.reduce((s, g) => s + g + 4, 0);
  const escala = Math.min(1.4, 66 / total);
  let r = 26;
  const aneis = meses.map((m, i) => {
    const g = grossuras[i]! * escala;
    r += g / 2 + 2;
    const anel = { m, r, g, n: porMes[m]! };
    r += g / 2 + 2;
    return anel;
  });
  return { max, aneis };
}

/* ————————————————— Medidas ————————————————— */

/** Largura do cartão no tamanho de referência, e o quanto a imagem o amplia. */
const LARGURA_DO_CARTAO = 640;
const LARGURA_DA_IMAGEM = 1200;
const MARGEM = 80;
const K = (LARGURA_DA_IMAGEM - 2 * MARGEM) / LARGURA_DO_CARTAO;

const ALTURA_DO_TOPO = 116;
const ALTURA_DA_CELULA = 73;
const ALTURA_DA_LINHA_DE_BAIXO = 63;
const ALTURA_DO_RODAPE = 35;

/** Quantas linhas de números e se há a linha "maior entrega / parceria", e o tamanho que dá. */
export function medidasDoCartao(nItens: number, temLinhaDeBaixo: boolean) {
  const linhas = Math.max(1, Math.ceil(nItens / 3));
  const altura =
    ALTURA_DO_TOPO +
    linhas * ALTURA_DA_CELULA +
    (temLinhaDeBaixo ? ALTURA_DA_LINHA_DE_BAIXO : 0) +
    ALTURA_DO_RODAPE;
  return {
    linhas,
    /** Altura do cartão, nas medidas de referência. */
    altura,
    larguraDaImagem: LARGURA_DA_IMAGEM,
    alturaDaImagem: Math.round(altura * K + 2 * MARGEM),
  };
}

/* ————————————————— Desenho ————————————————— */

export type DadosDoCartao = {
  ano: number;
  /** "REGINALDO · 2026 NO CONECTA". */
  etiqueta: string;
  /** "MESTRE DO FOCO". */
  perfil: string;
  /** O ícone do perfil como SVG com cor real (ver `svgDoIcone`); sem ele, o nome sai sem ícone. */
  iconeSvg: string | null;
  meses: number[];
  porMes: number[];
  /** Os números do cartão (até 6). */
  itens: { rotulo: string; valor: string }[];
  entrega: string | null;
  parceria: { rotulo: string; nome: string } | null;
};

/**
 * Tira o SVG de um ícone que já está na tela (os do lucide), pronto para virar imagem: sem
 * `currentColor` (que fora da página viraria preto) e com tamanho próprio.
 */
export function svgDoIcone(el: Element | null, cor: string): string | null {
  if (!el || el.tagName.toLowerCase() !== "svg") return null;
  const c = el.cloneNode(true) as SVGElement;
  c.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  c.setAttribute("width", "96");
  c.setAttribute("height", "96");
  c.removeAttribute("class");
  c.removeAttribute("style");
  return c.outerHTML.replace(/currentColor/g, cor);
}

function carregarSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((ok, falha) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => falha(new Error("Não foi possível ler o ícone."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** As fontes do cartão precisam estar carregadas antes de desenhar, senão o canvas usa outra. */
async function prepararFontes(textos: string): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    await Promise.all([
      document.fonts.load("800 24px 'Sora Variable'", textos),
      document.fonts.load("800 11px 'Manrope Variable'", textos),
      document.fonts.load("700 14px 'Manrope Variable'", textos),
    ]);
  } catch {
    /* sem a fonte, vale a de reserva: a imagem sai, só um pouco diferente */
  }
}

function retanguloArredondado(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

type Estilo = {
  fonte: string;
  cor: string;
  /** Em fração do tamanho da fonte, como o `letter-spacing` em em. */
  espaco?: number;
  alfa?: number;
  alinhar?: CanvasTextAlign;
};

function escrever(
  ctx: CanvasRenderingContext2D,
  s: string,
  x: number,
  yDoMeio: number,
  tamanho: number,
  e: Estilo,
  largura?: number,
) {
  ctx.save();
  ctx.font = e.fonte;
  ctx.fillStyle = e.cor;
  ctx.globalAlpha = e.alfa ?? 1;
  ctx.textAlign = e.alinhar ?? "left";
  ctx.textBaseline = "middle";
  if ("letterSpacing" in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
      `${((e.espaco ?? 0) * tamanho).toFixed(2)}px`;
  }
  let texto = s;
  if (largura !== undefined && ctx.measureText(texto).width > largura) {
    while (texto.length > 1 && ctx.measureText(`${texto}…`).width > largura) {
      texto = texto.slice(0, -1);
    }
    texto = `${texto.trimEnd()}…`;
  }
  ctx.fillText(texto, x, yDoMeio);
  ctx.restore();
}

const rotulo = (cor: string, alfa?: number): Estilo => ({
  fonte: `800 11px ${MANROPE}`,
  cor,
  espaco: 0.16,
  alfa,
});

/**
 * Desenha o cartão numa imagem PNG (data URL) de 1200 px de largura: o cartão sobre o verde da
 * mata, com anéis de árvore ao fundo, como a tela final da retrospectiva.
 */
export async function desenharCartao(
  dados: DadosDoCartao,
): Promise<{ dataUrl: string; largura: number; altura: number }> {
  const temLinhaDeBaixo = !!(dados.entrega || dados.parceria);
  const itens = dados.itens.slice(0, 6);
  const m = medidasDoCartao(itens.length, temLinhaDeBaixo);

  await prepararFontes(
    [
      dados.etiqueta,
      dados.perfil,
      String(dados.ano),
      ...itens.flatMap((i) => [i.rotulo, i.valor]),
      dados.entrega ?? "",
      dados.parceria ? `${dados.parceria.rotulo} ${dados.parceria.nome}` : "",
      "PLANTSIL · CONECTA",
    ].join(" "),
  );
  const icone = dados.iconeSvg ? await carregarSvg(dados.iconeSvg).catch(() => null) : null;

  const canvas = document.createElement("canvas");
  canvas.width = m.larguraDaImagem;
  canvas.height = m.alturaDaImagem;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Não foi possível preparar a imagem.");

  /* O fundo: o verde da mata, uma luz no canto e os anéis de árvore bem apagados. */
  ctx.fillStyle = CORES.mata;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const luz = ctx.createRadialGradient(0, 0, 0, 0, 0, canvas.width * 0.9);
  luz.addColorStop(0, "rgba(30, 94, 71, 0.6)");
  luz.addColorStop(1, "rgba(20, 61, 49, 0)");
  ctx.fillStyle = luz;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width * 0.94, canvas.height * 1.02);
  ctx.strokeStyle = "rgba(245, 239, 224, 0.06)";
  ctx.lineWidth = 3;
  for (let i = 0; i < 14; i++) {
    ctx.stroke(new Path2D(caminhoDoAnel(120 + i * 80, i + 3)));
  }
  ctx.restore();

  /* O cartão, nas medidas de referência (640 px de largura), ampliado por K. */
  ctx.save();
  ctx.translate(MARGEM, MARGEM);
  ctx.scale(K, K);
  const W = LARGURA_DO_CARTAO;
  const H = m.altura;

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 22;
  ctx.fillStyle = CORES.creme;
  retanguloArredondado(ctx, 0, 0, W, H, 26);
  ctx.fill();
  ctx.restore();

  ctx.save();
  retanguloArredondado(ctx, 0, 0, W, H, 26);
  ctx.clip();

  /* O topo dourado: anéis do ano, a etiqueta e o perfil. */
  ctx.fillStyle = CORES.ouro;
  ctx.fillRect(0, 0, W, ALTURA_DO_TOPO);

  ctx.save();
  ctx.translate(60, 60);
  ctx.scale(0.4, 0.4);
  ctx.fillStyle = CORES.mata;
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, Math.PI * 2);
  ctx.fill();
  const { aneis } = geometriaDosAneis(dados.meses, dados.porMes);
  ctx.lineCap = "round";
  aneis.forEach((a, i) => {
    ctx.strokeStyle = i % 2 ? CORES.mata : CORES.folha;
    ctx.globalAlpha = a.n === 0 ? 0.3 : 1;
    ctx.lineWidth = a.g;
    ctx.stroke(new Path2D(caminhoDoAnel(a.r, a.m)));
  });
  ctx.restore();
  escrever(ctx, String(dados.ano), 60, 60, 10, {
    fonte: `800 10px ${SORA}`,
    cor: CORES.creme,
    espaco: -0.03,
    alinhar: "center",
  });

  const xTexto = 116;
  escrever(ctx, dados.etiqueta, xTexto, 43, 11, rotulo(CORES.tinta, 0.6), W - xTexto - 20);
  let xPerfil = xTexto;
  if (icone) {
    ctx.drawImage(icone, xTexto, 59, 20, 20);
    xPerfil = xTexto + 28;
  }
  escrever(
    ctx,
    dados.perfil,
    xPerfil,
    69,
    24,
    { fonte: `800 24px ${SORA}`, cor: CORES.tinta, espaco: -0.03 },
    W - xPerfil - 20,
  );

  /* Os números: três por linha, com a linha fina de divisão da tela. */
  const larguraDaCelula = W / 3;
  const divisoria = `${CORES.tinta}14`;
  itens.forEach((it, i) => {
    const x = (i % 3) * larguraDaCelula;
    const y = ALTURA_DO_TOPO + Math.floor(i / 3) * ALTURA_DA_CELULA;
    escrever(
      ctx,
      it.valor,
      x + 16,
      y + 28,
      24,
      { fonte: `800 24px ${SORA}`, cor: CORES.tinta, espaco: -0.04 },
      larguraDaCelula - 32,
    );
    escrever(ctx, it.rotulo, x + 16, y + 52, 11, rotulo(CORES.tinta, 0.6), larguraDaCelula - 32);
    ctx.fillStyle = divisoria;
    ctx.fillRect(x, y + ALTURA_DA_CELULA - 1, larguraDaCelula, 1);
    if (i % 3 < 2) ctx.fillRect(x + larguraDaCelula - 1, y, 1, ALTURA_DA_CELULA);
  });

  /* "Maior entrega" e "parceria do ano". */
  let y = ALTURA_DO_TOPO + m.linhas * ALTURA_DA_CELULA;
  if (temLinhaDeBaixo) {
    const metade = W / 2;
    const celula = (x: number, titulo: string, texto: string, comBordaDireita: boolean) => {
      escrever(ctx, titulo, x + 20, y + 20, 11, rotulo(CORES.folha), metade - 40);
      escrever(
        ctx,
        texto,
        x + 20,
        y + 40,
        14,
        { fonte: `700 14px ${MANROPE}`, cor: CORES.tinta },
        metade - 40,
      );
      ctx.fillStyle = divisoria;
      if (comBordaDireita) ctx.fillRect(x + metade - 1, y, 1, ALTURA_DA_LINHA_DE_BAIXO);
    };
    if (dados.entrega) celula(0, "MAIOR ENTREGA", dados.entrega, true);
    // Como na tela: sem "maior entrega", a parceria ocupa a metade da esquerda.
    if (dados.parceria) {
      celula(dados.entrega ? metade : 0, dados.parceria.rotulo, dados.parceria.nome, false);
    }
    // A divisória de baixo cruza o cartão todo, mesmo com uma célula só.
    ctx.fillStyle = divisoria;
    ctx.fillRect(0, y + ALTURA_DA_LINHA_DE_BAIXO - 1, W, 1);
    y += ALTURA_DA_LINHA_DE_BAIXO;
  }

  escrever(ctx, "PLANTSIL · CONECTA", 20, y + ALTURA_DO_RODAPE / 2, 10, {
    fonte: `800 10px ${MANROPE}`,
    cor: CORES.tinta,
    espaco: 0.2,
    alfa: 0.5,
  });

  ctx.restore();
  ctx.restore();

  return {
    dataUrl: canvas.toDataURL("image/png"),
    largura: canvas.width,
    altura: canvas.height,
  };
}

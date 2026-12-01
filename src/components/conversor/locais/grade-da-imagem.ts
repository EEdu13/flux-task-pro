import type { Tracos } from "./tabelas";

/*
 * PDF → Excel: a tabela que está em IMAGEM (23/11/2026), a parte das contas — sem tela, sem pdf.js e
 * sem Tesseract, para testar no Node (`tests/grade-da-imagem.test.ts`). Quem desenha a imagem e chama o
 * Tesseract é `tabela-em-imagem.ts`.
 *
 * Calibrado com o PDF real do usuário (mapa de plantio: duas imagens de tabela de Excel, ~300 dpi):
 * ler a imagem inteira de uma vez errava a vírgula ("41,02" → "4102"), o "1" sozinho e o texto
 * branco sobre preto. O jeito que acertou tudo (66 de 66 linhas fechando a conta da própria tabela):
 *
 * 1. A GRADE vem da imagem: linhas finas (até ~1 pt) e retas, com fundo claro dos dois lados — o vão
 *    preto entre duas letras brancas, numa faixa escura, não tem. As faixas escuras (cabeçalho preto)
 *    dão a borda de cima e a de baixo; as verticais atravessam a faixa só por onde nenhuma frase passa
 *    (o título centralizado fica numa célula só; os títulos das colunas, cada um na sua).
 * 2. Cada CÉLULA é lida sozinha: recortada sem a borda, com o fundo virando branco (o cinza das linhas
 *    de total) ou invertida (a faixa preta), ampliada 3x.
 * 3. Duas leituras: em português (texto, acento) e, sem letras, em INGLÊS SÓ COM DÍGITOS — o modelo em
 *    inglês lê melhor número curto ("1,4", o "1" e o "0" sozinhos). Sem número válido, ele relê em 2x e
 *    em 4x. Quando as duas discordam: mesmos dígitos com e sem vírgula → fica a com vírgula (perder a
 *    vírgula é o erro comum); dígitos diferentes → uma terceira leitura desempata.
 * 4. Pela COLUNA: o mesmo texto com e sem acento, ou com "_" e espaço, vira um só (o OCR em português
 *    não escreve "_", e às vezes troca "E" por "É").
 */

/** Uma imagem em tons de cinza (0 = preto, 255 = branco), linha a linha. */
export type ImagemCinza = { largura: number; altura: number; px: Uint8Array };

/** Abaixo disto o pixel é tinta. */
const TINTA = 128;
/** Linha de grade: ao menos isto de comprimento... */
const COMPRIMENTO_DE_LINHA_PT = 6;
/** ...e no máximo isto de espessura (a faixa preta do cabeçalho é bem mais grossa). */
const ESPESSURA_DE_LINHA_PT = 1.2;
/** Fração dos pontos ao lado da linha que precisam ser claros. */
const LADOS_CLAROS = 0.9;

export type Horizontal = { y: number; x0: number; x1: number; faixa?: "topo" | "base" };
export type Vertical = { x: number; y0: number; y1: number };
export type LinhasDaImagem = {
  horizontais: Horizontal[];
  verticais: Vertical[];
  /** A imagem sem as linhas da grade (as linhas atrapalham a leitura). */
  semLinhas: Uint8Array;
};

/** Marca os pixels de tinta que estão em corridas de ao menos `minimo` na direção pedida. */
function corridas(tinta: Uint8Array, w: number, h: number, minimo: number, horizontal: boolean) {
  const saida = new Uint8Array(w * h);
  const [n1, n2] = horizontal ? [h, w] : [w, h];
  for (let a = 0; a < n1; a++) {
    let ini = -1;
    for (let b = 0; b <= n2; b++) {
      const dentro = b < n2 && tinta[horizontal ? a * w + b : b * w + a] === 1;
      if (dentro && ini < 0) ini = b;
      if (!dentro && ini >= 0) {
        if (b - ini >= minimo) {
          for (let k = ini; k < b; k++) saida[horizontal ? a * w + k : k * w + a] = 1;
        }
        ini = -1;
      }
    }
  }
  return saida;
}

/** Dos pixels marcados, fica só o que tem até `maxEsp` de espessura (a corrida na outra direção). */
function soFinos(m: Uint8Array, w: number, h: number, maxEsp: number, horizontal: boolean) {
  const saida = new Uint8Array(w * h);
  const [n1, n2] = horizontal ? [w, h] : [h, w];
  for (let a = 0; a < n1; a++) {
    let ini = -1;
    for (let b = 0; b <= n2; b++) {
      const i = horizontal ? b * w + a : a * w + b;
      const dentro = b < n2 && m[i] === 1;
      if (dentro && ini < 0) ini = b;
      if (!dentro && ini >= 0) {
        if (b - ini <= maxEsp) {
          for (let k = ini; k < b; k++) saida[horizontal ? k * w + a : a * w + k] = 1;
        }
        ini = -1;
      }
    }
  }
  return saida;
}

type Segmento = { pos: number; de: number; ate: number; ini: number; fim: number };

/** Os pixels de linha viram segmentos, juntando as fileiras vizinhas da mesma linha (a espessura). */
function segmentos(m: Uint8Array, w: number, h: number, horizontal: boolean): Segmento[] {
  const brutos: { pos: number; de: number; ate: number }[] = [];
  const [n1, n2] = horizontal ? [h, w] : [w, h];
  for (let a = 0; a < n1; a++) {
    let ini = -1;
    for (let b = 0; b <= n2; b++) {
      const dentro = b < n2 && m[horizontal ? a * w + b : b * w + a] === 1;
      if (dentro && ini < 0) ini = b;
      if (!dentro && ini >= 0) {
        brutos.push({ pos: a, de: ini, ate: b });
        ini = -1;
      }
    }
  }
  type Grupo = { ini: number; fim: number; de: number; ate: number; soma: number; n: number };
  const grupos: Grupo[] = [];
  for (const s of brutos) {
    const g = grupos.find((x) => s.pos - x.fim <= 2 && s.de <= x.ate + 3 && x.de <= s.ate + 3);
    if (g) {
      g.fim = s.pos;
      g.de = Math.min(g.de, s.de);
      g.ate = Math.max(g.ate, s.ate);
      g.soma += s.pos;
      g.n++;
    } else {
      grupos.push({ ini: s.pos, fim: s.pos, de: s.de, ate: s.ate, soma: s.pos, n: 1 });
    }
  }
  return grupos.map((g) => ({ pos: g.soma / g.n, de: g.de, ate: g.ate, ini: g.ini, fim: g.fim }));
}

/** Linha de grade de verdade tem fundo claro dos dois lados, a ~3 px, ao longo dela. */
function ladosClaros(img: ImagemCinza, s: Segmento, horizontal: boolean): boolean {
  const { largura: w, altura: h, px } = img;
  let claros = 0;
  let total = 0;
  for (let t = s.de; t < s.ate; t += 2) {
    for (const lado of [s.ini - 3, s.fim + 3]) {
      const [x, y] = horizontal ? [t, lado] : [lado, t];
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      total++;
      if (px[y * w + x]! >= TINTA) claros++;
    }
  }
  return total > 0 && claros / total >= LADOS_CLAROS;
}

/**
 * 1. As linhas da grade de uma imagem: as finas (que são apagadas da cópia que vai para o OCR) e as
 * bordas de cima e de baixo das faixas escuras (que ficam: são o fundo da faixa).
 */
export function linhasDaImagem(img: ImagemCinza, pxPorPt: number): LinhasDaImagem {
  const { largura: w, altura: h, px } = img;
  const tinta = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) tinta[i] = px[i]! < TINTA ? 1 : 0;
  const minimo = Math.round(COMPRIMENTO_DE_LINHA_PT * pxPorPt);
  const maxEsp = Math.max(2, Math.round(ESPESSURA_DE_LINHA_PT * pxPorPt));
  // O afinamento pode deixar pedaços de 1 ou 2 pixels de uma corrida grossa: segmento curto não é linha.
  const sh = segmentos(
    soFinos(corridas(tinta, w, h, minimo, true), w, h, maxEsp, true),
    w,
    h,
    true,
  ).filter((s) => s.ate - s.de >= minimo && ladosClaros(img, s, true));
  const sv = segmentos(
    soFinos(corridas(tinta, w, h, minimo, false), w, h, maxEsp, false),
    w,
    h,
    false,
  ).filter((s) => s.ate - s.de >= minimo && ladosClaros(img, s, false));

  const semLinhas = new Uint8Array(px);
  // Apaga com 1 pixel de folga: o halo do JPEG em volta da linha.
  for (const s of sh) {
    for (let y = Math.max(0, s.ini - 1); y <= Math.min(h - 1, s.fim + 1); y++) {
      for (let x = s.de; x < s.ate; x++) semLinhas[y * w + x] = 255;
    }
  }
  for (const s of sv) {
    for (let x = Math.max(0, s.ini - 1); x <= Math.min(w - 1, s.fim + 1); x++) {
      for (let y = s.de; y < s.ate; y++) semLinhas[y * w + x] = 255;
    }
  }

  const horizontais: Horizontal[] = sh.map((s) => ({ y: s.pos, x0: s.de, x1: s.ate }));
  // As bordas das faixas escuras: tinta de um lado, claro do outro, ao longo de uma linha comprida. A
  // borda de verdade tem, para FORA, 4 fileiras claras (o fundo da célula vizinha); a "borda" falsa no
  // meio do texto branco da faixa tem preto de novo logo depois.
  const claro = (x: number, y: number) => y < 0 || y >= h || px[y * w + x]! >= TINTA;
  for (let y = 0; y < h; y++) {
    for (const lado of [-1, 1] as const) {
      let ini = -1;
      for (let x = 0; x <= w; x++) {
        const borda = x < w && tinta[y * w + x] === 1 && claro(x, y + lado) && !claro(x, y - lado);
        if (borda && ini < 0) ini = x;
        if (!borda && ini >= 0) {
          let solida = x - ini >= minimo;
          for (let d = 1; solida && d <= 4; d++) {
            const yy = y + lado * d;
            if (yy < 0 || yy >= h) break; // a borda da própria imagem conta como fora
            let n = 0;
            for (let xx = ini; xx < x; xx++) if (px[yy * w + xx]! >= TINTA) n++;
            if (n < 0.8 * (x - ini)) solida = false;
          }
          if (solida) {
            horizontais.push({
              y: y + lado * 0.5,
              x0: ini,
              x1: x,
              faixa: lado < 0 ? "topo" : "base",
            });
          }
          ini = -1;
        }
      }
    }
  }
  const verticais: Vertical[] = sv.map((s) => ({ x: s.pos, y0: s.de, y1: s.ate }));
  return { horizontais, verticais, semLinhas };
}

/* ------------------- 1a. A grade de um print (Imagem → Excel, 01/12/2026) ------------------- */

/** A linha cinza é ao menos isto mais escura que o fundo dos dois lados. */
const VALE = 12;
/** A troca de faixa (linha zebrada, cabeçalho colorido): ao menos isto de diferença de tom... */
const DEGRAU = 15;
/** ...com o tom parado dos dois lados (dentro disto). */
const PARADO = 4;
/** Um vão da divisa de coluna até este tanto de vezes o pedaço vizinho é atravessado. */
const VAO_DA_DIVISA = 3;

/**
 * 1a. A grade de um print, que nem sempre é desenhada em preto, vira grade preta, para `linhasDaImagem`
 * achá-la como a de bordas pretas. Três casos do Excel:
 * - **a linha cinza** (a grade sem bordas, ~212, ou a borda clara da tabela formatada): fina, reta e
 *   mais escura que o fundo DOS DOIS LADOS — o branco, o azul-claro da faixa ou um de cada (o primeiro
 *   jeito, que pedia branco dos dois lados, perdia a linha entre a faixa azul e a branca, no print real
 *   do usuário). Ganha um miolo preto;
 * - **a troca de faixa** (a linha zebrada, o cabeçalho colorido), que às vezes não tem linha nenhuma:
 *   tom parado de um lado, outro tom parado do outro, ao longo de uma reta comprida. Vira uma linha;
 * - **a divisa de coluna que só aparece nas linhas brancas** (o preenchimento da faixa esconde a grade):
 *   os pedaços na mesma altura de x são ligados por cima da faixa, se nada escrito passa por ali.
 * A letra não vira linha: é curta numa direção e grossa na outra. A linha e a faixa que já são pretas
 * ficam como estão — pintada, a borda suavizada da linha preta engrossava, e a faixa preta perdia o
 * "fundo claro" que `linhasDaImagem` confere em volta dela.
 */
export function realcarGrade(img: ImagemCinza, pxPorPt: number): ImagemCinza {
  const { largura: w, altura: h, px } = img;
  const minimo = Math.round(COMPRIMENTO_DE_LINHA_PT * pxPorPt);
  const maxEsp = Math.max(2, Math.round(ESPESSURA_DE_LINHA_PT * pxPorPt));
  const d = maxEsp + 1; // o fundo, logo depois da linha mais grossa
  const em = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 255 : px[y * w + x]!);
  const saida = new Uint8Array(px);
  const divisas: Segmento[] = [];
  /** Uma linha achada nos passos 1 e 2, antes de pintar: os pontos (a, b) em sequência. */
  type Candidata = {
    horizontal: boolean;
    comprimento: number;
    pontos: number[];
    divisa: Segmento | null;
  };
  const candidatas: Candidata[] = [];
  // Pinta um ponto da linha (`a`: a fileira, na deitada, ou a coluna, na em pé; `b`: ao longo dela) só
  // se não houver outra linha a poucos px: a mesma linha às vezes vem em dois pedaços sobrepostos (um
  // nas fileiras 104–105, outro só na 104) e a troca de faixa cai junto da linha cinza. Duas linhas
  // coladas engrossam (ver o passo 1); a poucos px, cada uma vê a outra como "lado escuro"
  // (`ladosClaros`) e as duas são descartadas — a linha da tabela sumia (o print real do usuário).
  // A tinta que já estava na imagem só conta encostada (a borda preta de verdade, ao lado da troca de
  // faixa): a letra colada no pé da célula (o Excel alinha embaixo) não pode abrir buraco na linha.
  const pintado = new Uint8Array(w * h);
  const pintarSeLivre = (horizontal: boolean, a: number, b: number) => {
    for (let k = -maxEsp; k <= maxEsp; k++) {
      const [x, y] = horizontal ? [b, a + k] : [a + k, b];
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = y * w + x;
      if (pintado[i] || (Math.abs(k) <= 2 && px[i]! < TINTA)) return;
    }
    const [x, y] = horizontal ? [b, a] : [a, b];
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    saida[y * w + x] = 0;
    pintado[y * w + x] = 1;
  };
  // A linha de verdade tem fundo liso dos dois lados, logo ao lado dela: o tom de cada lado fica
  // parado, e só muda de vez em quando (a divisa que atravessa a zebra passa do azul ao branco uma vez
  // por linha da tabela). A borda da letra branca em negrito, com a sombra escura embaixo, também é um
  // "vale" comprido, mas colada nela está a letra, que vai e volta a cada poucos pixels (o cabeçalho do
  // print real do usuário, 01/12/2026). A 2 px da linha, e não mais longe: o Excel alinha o texto
  // embaixo, e a 6 px da linha de baixo da célula já está o pé das letras.
  const ladosLisos = (s: Segmento, horizontal: boolean) => {
    for (const lado of [s.ini - 2, s.fim + 2]) {
      let parados = 0;
      let total = 0;
      let antes = -1;
      for (let b = s.de; b < s.ate; b++) {
        const t = horizontal ? em(b, lado) : em(lado, b);
        // Até 12 tons: o halo da letra que acaba logo acima da linha (238–242 no azul de 233) ainda é
        // fundo; a letra muda mais de 100.
        if (antes >= 0) {
          total++;
          if (Math.abs(t - antes) <= VALE) parados++;
        }
        antes = t;
      }
      // 80%: a perna do "g" e do "ç" encosta na linha de vez em quando.
      if (total > 0 && parados < 0.8 * total) return false;
    }
    return true;
  };

  // 1. A linha cinza: o vale.
  for (const horizontal of [true, false]) {
    const marca = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const fundo = horizontal
          ? Math.min(em(x, y - d), em(x, y + d))
          : Math.min(em(x - d, y), em(x + d, y));
        if (px[y * w + x]! + VALE <= fundo) marca[y * w + x] = 1;
      }
    }
    const finos = soFinos(corridas(marca, w, h, minimo, horizontal), w, h, maxEsp, horizontal);
    const idx = (a: number, b: number) => (horizontal ? a * w + b : b * w + a);
    for (const s of segmentos(finos, w, h, horizontal)) {
      if (s.ate - s.de < minimo) continue;
      if (!ladosLisos(s, horizontal)) continue;
      let marcados = 0;
      let tinta = 0;
      for (let a = s.ini; a <= s.fim; a++) {
        for (let b = s.de; b < s.ate; b++) {
          const i = idx(a, b);
          if (!finos[i]) continue;
          marcados++;
          if (px[i]! < TINTA) tinta++;
        }
      }
      if (tinta > 0.1 * marcados) continue; // já é preta
      // Pintada com 1 px: a linha preta de 2 px ou mais tem "borda de faixa escura" em cima e embaixo, e
      // `faixasDaImagem` juntava a de baixo de uma linha com a da seguinte — a linha da tabela inteira
      // virava uma faixa, lida de uma vez, por cima das divisas (o print real do usuário, 01/12/2026).
      // Reta (até 3 px de altura no todo): a fileira mais escura, inteira. Torta: o mais escuro de cada corte.
      const pontos: number[] = [];
      if (s.fim - s.ini <= 3) {
        let melhor = s.ini;
        let menor = Infinity;
        for (let a = s.ini; a <= s.fim; a++) {
          let soma = 0;
          for (let b = s.de; b < s.ate; b++) soma += px[idx(a, b)]!;
          if (soma < menor) {
            menor = soma;
            melhor = a;
          }
        }
        for (let b = s.de; b < s.ate; b++) pontos.push(melhor, b);
      } else {
        for (let b = s.de; b < s.ate; b++) {
          let melhor = -1;
          for (let a = s.ini; a <= s.fim; a++) {
            const i = idx(a, b);
            if (finos[i] && (melhor < 0 || px[i]! < px[idx(melhor, b)]!)) melhor = a;
          }
          if (melhor >= 0) pontos.push(melhor, b);
        }
      }
      candidatas.push({
        horizontal,
        comprimento: s.ate - s.de,
        pontos,
        divisa: horizontal ? null : s,
      });
    }
  }

  // 2. A troca de faixa, deitada: o tom parado em cima, outro tom parado embaixo, os dois claros. Entre
  // eles cabem até 4 fileiras de passagem (o print reduzido borra a troca; a do cabeçalho do usuário
  // tinha 3).
  const degrau = new Uint8Array(w * h);
  for (let y = 4; y < h - 3; y++) {
    for (let x = 0; x < w; x++) {
      const a2 = px[(y - 4) * w + x]!;
      const a = px[(y - 3) * w + x]!;
      const b = px[(y + 2) * w + x]!;
      const b2 = px[(y + 3) * w + x]!;
      if (
        Math.abs(a - b) >= DEGRAU &&
        Math.abs(a - a2) <= PARADO &&
        Math.abs(b - b2) <= PARADO &&
        Math.min(a, b) >= TINTA
      ) {
        degrau[y * w + x] = 1;
      }
    }
  }
  // A troca nítida marca até 6 fileiras (a janela acima): a espessura máxima é a da janela.
  const trocas = soFinos(corridas(degrau, w, h, minimo, true), w, h, Math.max(maxEsp, 6), true);
  for (const s of segmentos(trocas, w, h, true)) {
    if (s.ate - s.de < minimo) continue;
    const y = Math.round(s.pos);
    const pontos: number[] = [];
    for (let x = s.de; x < s.ate; x++) pontos.push(y, x);
    candidatas.push({ horizontal: true, comprimento: s.ate - s.de, pontos, divisa: null });
  }

  // As linhas pintadas da mais comprida para a mais curta: perto de uma linha, ganha a que vai mais
  // longe. Os pedacinhos falsos embaixo das letras brancas do cabeçalho, a 5 px da borda dele, eram
  // pintados antes e abriam buraco na borda de verdade (o print real do usuário, 01/12/2026).
  candidatas.sort((p, q) => q.comprimento - p.comprimento);
  for (const c of candidatas) {
    for (let k = 0; k < c.pontos.length; k += 2)
      pintarSeLivre(c.horizontal, c.pontos[k]!, c.pontos[k + 1]!);
    if (c.divisa) divisas.push(c.divisa);
  }

  // 3. A divisa de coluna atravessa a faixa colorida: os pedaços na mesma altura de x, ligados.
  const grupos: Segmento[][] = [];
  for (const s of [...divisas].sort((p, q) => p.pos - q.pos)) {
    const g = grupos.find((g) => Math.abs(g[g.length - 1]!.pos - s.pos) <= 2);
    if (g) g.push(s);
    else grupos.push([s]);
  }
  // Algo escrito no caminho (o título que passa por cima da divisa): não atravessa.
  const livre = (x: number, de: number, ate: number) => {
    for (let y = de; y < ate; y++) {
      for (let dx = -1; dx <= 1; dx++) if (em(x + dx, y) < TINTA) return false;
    }
    return true;
  };
  const pintar = (x: number, de: number, ate: number) => {
    for (let y = Math.max(0, de); y < Math.min(h, ate); y++) saida[y * w + x] = 0;
  };
  const extensoes: { x: number; de: number; ate: number }[] = [];
  for (const g of grupos) {
    g.sort((p, q) => p.de - q.de);
    const x = Math.round(g.reduce((soma, s) => soma + s.pos, 0) / g.length);
    for (let k = 1; k < g.length; k++) {
      const p = g[k - 1]!;
      const q = g[k]!;
      const vao = q.de - p.ate;
      if (vao <= 0 || vao > VAO_DA_DIVISA * Math.max(p.ate - p.de, q.ate - q.de)) continue;
      if (livre(x, p.ate, q.de)) pintar(x, p.ate, q.de);
    }
    // O maior fim, não o do último: a mesma borda às vezes vem com um pedaço repetido, mais curto.
    extensoes.push({ x, de: g[0]!.de, ate: Math.max(...g.map((s) => s.ate)) });
  }
  // A divisa que começa mais embaixo (ou acaba mais em cima) que as inteiras vai até onde elas vão: no
  // print do usuário, a de "Nome do Produto" | "Receita" só existia da 3ª linha para baixo, e o
  // cabeçalho e a 1ª linha dessas duas colunas viravam uma célula só. Inteiras: as de 90% da mais
  // comprida ou mais (as bordas da tabela, ao menos); estendidas: as de ao menos metade dela, e só se
  // nada escrito estiver no caminho.
  const maior = Math.max(0, ...extensoes.map((e) => e.ate - e.de));
  const compridas = extensoes.filter((e) => e.ate - e.de >= 0.5 * maior);
  const inteiras = extensoes.filter((e) => e.ate - e.de >= 0.9 * maior);
  if (compridas.length >= 3 && inteiras.length >= 2) {
    const topo = Math.min(...inteiras.map((e) => e.de));
    const pe = Math.max(...inteiras.map((e) => e.ate));
    for (const e of compridas) {
      if (e.de > topo && livre(e.x, topo, e.de)) pintar(e.x, topo, e.de);
      if (e.ate < pe && livre(e.x, e.ate, pe)) pintar(e.x, e.ate, pe);
    }
  }
  return { largura: w, altura: h, px: saida };
}

/** O botão de filtro é claro e quase cheio (a seta ocupa pouco)... */
const CHEIO_DO_BOTAO = 0.75;
/** ...e fica numa faixa de cor (o cabeçalho da tabela formatada): o contorno dele é mais escuro que isto. */
const FAIXA_EM_VOLTA = 200;

/**
 * 1b. O botão de filtro do Excel (o quadradinho claro com a seta, no fim de cada título da tabela
 * formatada) é apagado: lido junto com o título, ele virava letra ("Receitam", "— À"). É uma mancha
 * clara, quadrada, quase cheia, do tamanho de uma letra ou pouco mais, sobre uma faixa de cor; a letra
 * branca do título não é assim (o "O" é vazado, o "I" é fino). `letra`: a altura da letra, em pixels.
 */
export function apagarBotoesDeFiltro(img: ImagemCinza, letra: number): ImagemCinza {
  const { largura: w, altura: h, px } = img;
  const em = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 255 : px[y * w + x]!);
  // 225: a borda cinza do botão (150–217, no print do usuário) o separa da letra branca que encosta
  // nele ("Produt▼"); com 215, os dois viravam uma mancha só e o botão ficava.
  const claro = (i: number) => px[i]! >= 225;
  const visto = new Uint8Array(w * h);
  const pilha = new Int32Array(w * h);
  const saida = new Uint8Array(px);
  for (let inicio = 0; inicio < w * h; inicio++) {
    if (visto[inicio] || !claro(inicio)) continue;
    let topo = 0;
    pilha[topo++] = inicio;
    visto[inicio] = 1;
    let x0 = w;
    let x1 = -1;
    let y0 = h;
    let y1 = -1;
    let n = 0;
    let grande = false;
    while (topo > 0) {
      const i = pilha[--topo]!;
      const x = i % w;
      const y = (i - x) / w;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x1 - x0 > 3 * letra || y1 - y0 > 3 * letra) grande = true; // o fundo branco: segue marcando
      for (const j of [i - w, i + w, x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1]) {
        if (j >= 0 && j < w * h && !visto[j] && claro(j)) {
          visto[j] = 1;
          pilha[topo++] = j;
        }
      }
    }
    if (grande) continue;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bh < 0.7 * letra || bh > 2.5 * letra || bw < 0.75 * bh || bw > 1.33 * bh) continue;
    if (n < CHEIO_DO_BOTAO * bw * bh) continue;
    // O contorno, 3 px para fora: o tom da faixa em volta.
    const volta: number[] = [];
    for (let x = x0 - 3; x <= x1 + 3; x++) volta.push(em(x, y0 - 3), em(x, y1 + 3));
    for (let y = y0 - 3; y <= y1 + 3; y++) volta.push(em(x0 - 3, y), em(x1 + 3, y));
    volta.sort((a, b) => a - b);
    const tom = volta[Math.floor(volta.length / 2)]!;
    if (tom >= FAIXA_EM_VOLTA) continue;
    // A borda cinza do botão fica de fora da mancha clara; ampliada, ela tem 2 px ou mais, e o resto
    // dela era lido como ":" ("Volum:").
    const folga = Math.max(2, Math.round(0.2 * letra));
    for (let y = Math.max(0, y0 - folga); y <= Math.min(h - 1, y1 + folga); y++) {
      for (let x = Math.max(0, x0 - folga); x <= Math.min(w - 1, x1 + folga); x++) {
        saida[y * w + x] = tom;
      }
    }
  }
  return { largura: w, altura: h, px: saida };
}

/* ----------------------------- 1b. As faixas escuras ----------------------------- */

export type Faixa = { x0: number; y0: number; x1: number; y1: number };

/** Os pedaços da mesma borda (interrompida onde uma vertical a cruza) viram uma borda só. */
function juntarPedacos(ls: Horizontal[]): Horizontal[] {
  const saida: Horizontal[] = [];
  for (const l of [...ls].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    const u = saida.find((s) => Math.abs(s.y - l.y) <= 1 && l.x0 - s.x1 <= 4 && s.x0 - l.x1 <= 4);
    if (u) {
      u.x0 = Math.min(u.x0, l.x0);
      u.x1 = Math.max(u.x1, l.x1);
    } else {
      saida.push({ ...l });
    }
  }
  return saida;
}

/** As faixas escuras: cada borda de cima com a borda de baixo mais próxima que ocupa a mesma largura. */
export function faixasDaImagem(horizontais: Horizontal[]): Faixa[] {
  const topos = juntarPedacos(horizontais.filter((l) => l.faixa === "topo"));
  const bases = juntarPedacos(horizontais.filter((l) => l.faixa === "base"));
  const sobrepoe = (a: Horizontal, b: Horizontal) =>
    Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const faixas: Faixa[] = [];
  for (const t of topos) {
    const b = bases
      .filter((b) => b.y > t.y + 4 && sobrepoe(t, b) >= 0.8 * Math.min(t.x1 - t.x0, b.x1 - b.x0))
      .sort((p, q) => p.y - q.y)[0];
    if (b) faixas.push({ x0: Math.max(t.x0, b.x0), x1: Math.min(t.x1, b.x1), y0: t.y, y1: b.y });
  }
  return faixas;
}

/** Uma palavra lida, com a caixa em pixels (da imagem ou do recorte, conforme quem pergunta). */
export type PalavraNaImagem = { x0: number; y0: number; x1: number; y1: number; t: string };

/**
 * A faixa por dentro (lida inteira, em linhas de texto): o meio entre duas linhas de texto vira uma
 * divisão; cada vertical que encosta na faixa a atravessa, a partir do lado dela, enquanto nenhuma
 * FRASE passar por cima dela. Frase = palavras separadas por um espaço comum (até uma altura de letra);
 * a frase em que alguma palavra passa por cima de uma divisa (o título centralizado) fica numa célula só.
 * Muda as `verticais` (o prolongamento) e devolve as divisões novas.
 */
export function atravessarFaixa(
  f: Faixa,
  linhas: PalavraNaImagem[][],
  verticais: Vertical[],
): Horizontal[] {
  const ordenadas = linhas
    .filter((l) => l.length > 0)
    .map((ws) => ({
      ws,
      y0: Math.min(...ws.map((w) => w.y0)),
      y1: Math.max(...ws.map((w) => w.y1)),
    }))
    .sort((a, b) => a.y0 - b.y0);
  const extras: Horizontal[] = [];
  const cortes = [f.y0];
  for (let i = 1; i < ordenadas.length; i++) {
    const y = (ordenadas[i - 1]!.y1 + ordenadas[i]!.y0) / 2;
    cortes.push(y);
    extras.push({ y, x0: f.x0, x1: f.x1 });
  }
  cortes.push(f.y1);
  const internas = verticais.filter((v) => v.x >= f.x0 + 2 && v.x <= f.x1 - 2);
  const passaPorCima = (w: PalavraNaImagem, x: number) => w.x0 + 2 < x && x < w.x1 - 2;
  const sub = ordenadas.map((l, i) => {
    const ws = [...l.ws].sort((a, b) => a.x0 - b.x0);
    const frases: { x0: number; x1: number; alt: number; ws: PalavraNaImagem[] }[] = [];
    for (const w of ws) {
      const fr = frases[frases.length - 1];
      const alt = Math.max(w.y1 - w.y0, fr?.alt ?? 0);
      if (fr && w.x0 - fr.x1 <= alt) {
        fr.x1 = Math.max(fr.x1, w.x1);
        fr.ws.push(w);
        fr.alt = alt;
      } else {
        frases.push({ x0: w.x0, x1: w.x1, alt: w.y1 - w.y0, ws: [w] });
      }
    }
    const bloqueadas = new Set<Vertical>();
    for (const fr of frases) {
      if (!fr.ws.some((w) => internas.some((v) => passaPorCima(w, v.x)))) continue;
      for (const v of internas) if (fr.x0 - 2 < v.x && v.x < fr.x1 + 2) bloqueadas.add(v);
    }
    return { y0: cortes[i]!, y1: cortes[i + 1]!, ws, bloqueadas };
  });
  for (const v of internas) {
    const corta = (s: (typeof sub)[number]) =>
      s.bloqueadas.has(v) || s.ws.some((w) => passaPorCima(w, v.x));
    if (Math.abs(v.y0 - f.y1) <= 4) {
      for (const s of [...sub].reverse()) {
        if (corta(s)) break;
        v.y0 = s.y0;
      }
    } else if (Math.abs(v.y1 - f.y0) <= 4) {
      for (const s of sub) {
        if (corta(s)) break;
        v.y1 = s.y1;
      }
    }
  }
  return extras;
}

/**
 * As linhas da imagem como traços da página, em pontos (o mesmo sistema de `tabelas.ts`). A escala
 * vem por eixo: a imagem esticada para caber na página tem uma em cada.
 */
export function tracosEmPontos(
  horizontais: Horizontal[],
  verticais: Vertical[],
  escala: { x: number; y: number },
  origem: { x: number; y: number },
): Tracos {
  const X = (p: number) => origem.x + p / escala.x;
  const Y = (p: number) => origem.y + p / escala.y;
  return {
    horizontais: horizontais.map((l) => ({ x0: X(l.x0), x1: X(l.x1), y0: Y(l.y), y1: Y(l.y) })),
    verticais: verticais.map((l) => ({ x0: X(l.x), x1: X(l.x), y0: Y(l.y0), y1: Y(l.y1) })),
  };
}

/* --------------------------------- 2. A célula --------------------------------- */

/**
 * O miolo de uma célula, em pixels da imagem (sem a borda), e se o fundo dela é escuro. `fundo`: o
 * tom do fundo MÉDIO com letra clara (o cabeçalho azul da tabela formatada do Excel, ~142), que o
 * recorte estica até o branco; no fundo escuro de verdade (a faixa preta), não vem.
 */
export type Miolo = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  escuro: boolean;
  fundo?: number;
};

/** O fundo médio só conta como "escuro" abaixo disto (acima, é o cinza das linhas de total). */
const FUNDO_MEDIO = 190;
/** A letra clara no fundo médio é ao menos isto mais clara que ele. */
const LETRA_CLARA = 60;

/** O miolo da célula entre as bordas dadas (px); `null` se ela está vazia. */
export function mioloDaCelula(
  img: ImagemCinza,
  semLinhas: Uint8Array,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
): Miolo | null {
  const w = img.largura;
  const x0 = Math.max(0, Math.ceil(bx0) + 2);
  const y0 = Math.max(0, Math.ceil(by0) + 2);
  const x1 = Math.min(img.largura, Math.floor(bx1) - 1);
  const y1 = Math.min(img.altura, Math.floor(by1) - 1);
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;
  let soma = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) soma += img.px[y * w + x]!;
  let escuro = soma / ((x1 - x0) * (y1 - y0)) < 110;
  // O fundo médio (o tom mais comum, nem escuro nem claro) com mais letra clara que escura: a letra
  // branca no cabeçalho colorido. Lida invertida, como a da faixa preta.
  let fundo: number | undefined;
  if (!escuro) {
    const hist = new Uint32Array(256);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[semLinhas[y * w + x]!]!++;
    let moda = 255;
    for (let v = 0; v < 256; v++) if (hist[v]! > hist[moda]!) moda = v;
    if (moda >= TINTA && moda < FUNDO_MEDIO) {
      let claras = 0;
      let escuras = 0;
      for (let v = 0; v < 256; v++) {
        if (v > moda + LETRA_CLARA) claras += hist[v]!;
        else if (v < moda - LETRA_CLARA) escuras += hist[v]!;
      }
      if (claras > escuras && claras >= 6) {
        escuro = true;
        fundo = moda;
      }
    }
  }
  let tinta = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = semLinhas[y * w + x]!;
      if (fundo !== undefined ? v > fundo + LETRA_CLARA : escuro ? v > 160 : v < TINTA) tinta++;
    }
  }
  if (tinta < 6) return null;
  if (fundo === undefined) return { x0, y0, x1, y1, escuro };
  // No fundo médio, 2 px a menos de cada lado: o apagado da linha da grade é branco, e invertido vira
  // um risco escuro colado na borda, que a leitura das pontas (`tintaNaoLida`) lia como "I" ("I Data").
  return { x0: x0 + 2, y0: y0 + 2, x1: x1 - 2, y1: y1 - 2, escuro, fundo };
}

/** Um recorte pronto para o OCR (cinza, texto escuro em fundo branco) e onde ele está na imagem. */
export type Recorte = ImagemCinza & {
  origemX: number;
  origemY: number;
  fator: number;
  margem: number;
};

/** Margem branca em volta do recorte: o Tesseract lê mal o texto encostado na borda. */
export const MARGEM_DO_RECORTE = 16;

/**
 * O miolo para o OCR: o tom do fundo vira branco (o cinza das linhas de total some), o fundo escuro
 * é invertido (o texto branco vira preto), ampliado `fator` vezes (bilinear), com margem branca.
 */
export function recortar(
  semLinhas: Uint8Array,
  larguraDaImagem: number,
  m: Miolo,
  fator: number,
): Recorte {
  const W = larguraDaImagem;
  const { x0, y0, x1, y1, escuro } = m;
  const w = x1 - x0;
  const h = y1 - y0;
  let fundo = 255;
  if (!escuro) {
    const hist = new Uint32Array(256);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[semLinhas[y * W + x]!]!++;
    let max = 0;
    for (let v = 0; v < 256; v++) {
      if (hist[v]! > max) {
        max = hist[v]!;
        fundo = v;
      }
    }
    if (fundo < 150) fundo = 255; // fundo escuro demais para ser só um cinza: não mexe
  }
  const margem = MARGEM_DO_RECORTE;
  const ww = Math.round(w * fator);
  const hh = Math.round(h * fator);
  const largura = ww + 2 * margem;
  const altura = hh + 2 * margem;
  const px = new Uint8Array(largura * altura).fill(255);
  const v = (i: number, j: number) => semLinhas[(y0 + j) * W + x0 + i]!;
  for (let Y = 0; Y < hh; Y++) {
    const sy = Math.min(h - 1, Math.max(0, (Y + 0.5) / fator - 0.5));
    const ay = Math.floor(sy);
    const by = Math.min(h - 1, ay + 1);
    const fy = sy - ay;
    for (let X = 0; X < ww; X++) {
      const sx = Math.min(w - 1, Math.max(0, (X + 0.5) / fator - 0.5));
      const ax = Math.floor(sx);
      const bx = Math.min(w - 1, ax + 1);
      const fx = sx - ax;
      let p =
        v(ax, ay) * (1 - fx) * (1 - fy) +
        v(bx, ay) * fx * (1 - fy) +
        v(ax, by) * (1 - fx) * fy +
        v(bx, by) * fx * fy;
      if (m.fundo !== undefined) {
        // Fundo médio com letra clara: até o meio do caminho entre o fundo e o branco, é fundo (vira
        // branco; o resto da borda clara da régua, na beira da célula, virava um "I"); daí até o
        // branco, a letra, cada vez mais preta.
        const limiar = m.fundo + (255 - m.fundo) / 2;
        p = p <= limiar ? 255 : Math.max(0, 255 - ((p - limiar) * 255) / (255 - limiar));
      } else {
        p = escuro ? 255 - p : fundo < 250 ? Math.min(255, (p * 255) / fundo) : p;
      }
      px[(Y + margem) * largura + X + margem] = Math.round(p);
    }
  }
  return { largura, altura, px, origemX: x0, origemY: y0, fator, margem };
}

/** Um ponto do recorte de volta para a imagem. */
export function naImagem(r: Recorte, x: number, y: number): { x: number; y: number } {
  return { x: r.origemX + (x - r.margem) / r.fator, y: r.origemY + (y - r.margem) / r.fator };
}

/**
 * A tinta nas pontas do recorte que o OCR não leu (o "I" sozinho no começo de "I 144 - EUCALIPTO",
 * que o Tesseract pula): um pedaço de ao menos 40% da altura da letra antes da primeira palavra ou
 * depois da última, recortado para ser lido como uma letra só.
 */
export function tintaNaoLida(
  r: Recorte,
  palavras: PalavraNaImagem[],
): { lado: "esq" | "dir"; recorte: Recorte }[] {
  if (palavras.length === 0) return [];
  const { largura: W, altura: H, px } = r;
  const temTinta = (x: number) => {
    for (let y = 0; y < H; y++) if (px[y * W + x]! < TINTA) return true;
    return false;
  };
  let esq = -1;
  let dir = -1;
  for (let x = 0; x < W; x++) {
    if (temTinta(x)) {
      esq = x;
      break;
    }
  }
  for (let x = W - 1; x >= 0; x--) {
    if (temTinta(x)) {
      dir = x;
      break;
    }
  }
  const p0 = Math.min(...palavras.map((p) => p.x0));
  const p1 = Math.max(...palavras.map((p) => p.x1));
  const altura = Math.max(...palavras.map((p) => p.y1 - p.y0));
  const sobras: { lado: "esq" | "dir"; x0: number; x1: number }[] = [];
  if (esq >= 0 && p0 - esq > 0.4 * altura)
    sobras.push({ lado: "esq", x0: Math.max(0, esq - 6), x1: p0 - 2 });
  if (dir >= 0 && dir - p1 > 0.4 * altura)
    sobras.push({ lado: "dir", x0: p1 + 2, x1: Math.min(W, dir + 7) });
  return sobras.map((s) => {
    const largura = s.x1 - s.x0 + 2 * r.margem;
    const sub = new Uint8Array(largura * H).fill(255);
    for (let y = 0; y < H; y++) {
      for (let x = s.x0; x < s.x1; x++) sub[y * largura + x - s.x0 + r.margem] = px[y * W + x]!;
    }
    return { lado: s.lado, recorte: { ...r, largura, px: sub } };
  });
}

/**
 * O sublinhado entre duas palavras ("AREA_SILVICULTURA"): o OCR em português não o escreve — põe um
 * espaço, ou uma vírgula ("Micro, Regiao"). É um risco que cobre o vão entre as palavras, embaixo.
 * Devolve o texto com os "_" no lugar; `null` se não achou nenhum.
 */
export function comSublinhados(r: Recorte, palavras: PalavraNaImagem[]): string | null {
  if (palavras.length < 2) return null;
  const { largura: W, altura: H, px } = r;
  const ps = [...palavras].sort((p, q) => p.x0 - q.x0);
  let achou = false;
  let saida = ps[0]!.t;
  for (let i = 1; i < ps.length; i++) {
    const e = ps[i - 1]!;
    const d = ps[i]!;
    const altura = Math.max(e.y1 - e.y0, d.y1 - d.y0);
    const base = Math.max(e.y1, d.y1);
    const x0 = Math.max(0, e.x1 + 1);
    const x1 = Math.min(W, d.x0 - 1);
    let risco = false;
    if (x1 - x0 >= 3) {
      const de = Math.max(0, base - Math.round(0.2 * altura));
      const ate = Math.min(H - 1, base + Math.round(0.25 * altura));
      for (let y = de; y <= ate && !risco; y++) {
        let n = 0;
        for (let x = x0; x < x1; x++) if (px[y * W + x]! < TINTA) n++;
        if (n >= 0.8 * (x1 - x0)) risco = true;
      }
    }
    if (risco) {
      saida = saida.replace(/[.,;:]+$/, "") + "_" + d.t.replace(/^[.,;:]+/, "");
      achou = true;
    } else {
      saida += " " + d.t;
    }
  }
  return achou ? limparLeitura(saida) : null;
}

/* -------------------------------- 3. A leitura -------------------------------- */

/** O que sobra da borda e do fundo nas pontas da leitura ("— Quadra", "Variedade =") sai. */
export function limparLeitura(t: string): string {
  return t
    .replace(/\s+/g, " ")
    .replace(/^[\s—–=“”"'_~-]+(?=\S)/, "")
    .replace(/(?<=\S)[\s—–=“”"'|_~]+$/, "")
    .trim();
}

export function letrasEm(t: string): number {
  return (t.match(/[A-Za-zÀ-ú]/g) ?? []).length;
}

const semEspaco = (t: string) => t.replace(/\s+/g, "");
const soDigitos = (t: string) => t.replace(/\D/g, "");
const ehTraco = (t: string) => /^[-–—]{1,2}$/.test(t);

/** Uma leitura do Tesseract: o texto (já limpo), a confiança (0–100) e as palavras, no recorte. */
export type Leitura = { t: string; c: number; palavras: PalavraNaImagem[] };
/**
 * Quem lê: "por" é o português sem restrição; "eng" é o inglês só com dígitos e pontuação
 * ("0123456789,.-/:"). O modo é o do Tesseract: "7" uma linha, "6" um bloco, "10" uma letra.
 */
export type Ler = (idioma: "por" | "eng", r: Recorte, modo: "6" | "7" | "10") => Promise<Leitura>;

/** O que uma célula virou. `incerta`: as leituras não chegaram a um acordo (ou não deu para ler). */
export type CelulaLida = { texto: string; numero: string | null; incerta: boolean };

/**
 * 3. A leitura de uma célula (passo 3 do topo). `valido` diz se o texto é um número ou uma data (o
 * `lerValor` de `tabelas.ts`, que entra por parâmetro para este arquivo não importar nada).
 */
export async function lerCelula(
  semLinhas: Uint8Array,
  larguraDaImagem: number,
  m: Miolo,
  umaLinha: boolean,
  ler: Ler,
  valido: (t: string) => boolean,
): Promise<CelulaLida> {
  const modo = umaLinha ? "7" : "6";
  const r3 = recortar(semLinhas, larguraDaImagem, m, 3);
  const a = await ler("por", r3, modo);
  a.t = a.t.replace(/(^|\s)\|(?=\s|$)/g, "$1I"); // o "I" sozinho lido como "|"
  // É texto: 3 letras ou mais bem lidas; 2 letras só com mais confiança (o "0" lido "jo)" vem com
  // confiança ~60, no limite); 1 letra só com muita (o "E" da coluna, mas não o "1" lido "É").
  const n = letrasEm(a.t);
  const ehTexto =
    (n >= 3 && a.c >= 60) || (n === 2 && a.c >= 75) || (n === 1 && !/\d/.test(a.t) && a.c >= 80);

  if (ehTexto) {
    let texto = a.t;
    if (umaLinha && a.palavras.length >= 2) texto = comSublinhados(r3, a.palavras) ?? texto;
    if (umaLinha) {
      for (const s of tintaNaoLida(r3, a.palavras)) {
        const extra = (await ler("por", s.recorte, "10")).t.replace(/\|/g, "I");
        if (/^[A-Za-zÀ-ú0-9]{1,2}$/.test(extra)) {
          texto = s.lado === "esq" ? `${extra} ${texto}` : `${texto} ${extra}`;
        }
      }
    }
    return { texto, numero: null, incerta: false };
  }

  // Palavra de verdade (3 letras ou mais) lida com pouca confiança — o "1 Total" da linha cinza: a
  // leitura só de dígitos acharia o "1" e jogaria o "Total" fora. Ela só serve para ver se é o traço.
  if (n >= 3) {
    const b = await ler("eng", r3, modo);
    if (ehTraco(semEspaco(b.t))) return { texto: "-", numero: null, incerta: false };
    // Uma segunda leitura em português, em 2x: o mesmo texto confirma; senão, fica a mais confiante.
    const a2 = await ler("por", recortar(semLinhas, larguraDaImagem, m, 2), modo);
    a2.t = a2.t.replace(/(^|\s)\|(?=\s|$)/g, "$1I");
    if (a2.t === a.t) return { texto: a.t, numero: null, incerta: false };
    const melhor = a2.c > a.c ? a2 : a;
    return { texto: melhor.t, numero: null, incerta: melhor.c < 50 };
  }

  // Sem letras (ou leitura fraca): o inglês só com dígitos, em 3x, 2x e 4x, até dar número válido.
  const numeroDe = (t: string) => (valido(semEspaco(t)) ? semEspaco(t) : null);
  const aNum = letrasEm(a.t) === 0 ? numeroDe(a.t) : null;
  // O "R$" que o português leu volta na frente do número (01/12/2026): a leitura só com dígitos o
  // descarta, e a coluna de Receita do print do usuário saía número comum, sem o formato de moeda.
  const emReais = /R\s?\$/.test(a.t);
  const reais = (n: string | null) => (n && emReais ? `R$ ${n}` : n);
  let bNum: string | null = null;
  let bCru = "";
  for (const fator of [3, 2, 4]) {
    const b = await ler(
      "eng",
      fator === 3 ? r3 : recortar(semLinhas, larguraDaImagem, m, fator),
      modo,
    );
    if (!bCru || ehTraco(semEspaco(b.t))) bCru = semEspaco(b.t);
    bNum = numeroDe(b.t);
    if (bNum) break;
  }
  if (aNum && bNum && aNum !== bNum) {
    // Mesmos dígitos, só a pontuação muda: perder a vírgula é o erro comum; fica a que tem.
    if (soDigitos(aNum) === soDigitos(bNum)) {
      return {
        texto: "",
        numero: reais(/[,.]/.test(aNum) && !/[,.]/.test(bNum) ? aNum : bNum),
        incerta: false,
      };
    }
    // Dígitos diferentes: o inglês em 2x (o que melhor lê dígito sozinho) desempata; depois o português.
    const r2 = recortar(semLinhas, larguraDaImagem, m, 2);
    for (const idioma of ["eng", "por"] as const) {
      const c = semEspaco((await ler(idioma, r2, modo)).t);
      if (c === aNum || c === bNum) return { texto: "", numero: reais(c), incerta: false };
    }
    return { texto: "", numero: reais(a.c >= 85 ? aNum : bNum), incerta: true };
  }
  if (bNum) return { texto: "", numero: reais(bNum), incerta: false };
  if (aNum) return { texto: "", numero: reais(aNum), incerta: a.c < 70 };
  // O traço sozinho ("-", célula sem valor): o português lê lixo; o inglês só com dígitos lê o traço.
  if (ehTraco(bCru)) return { texto: "-", numero: null, incerta: false };
  if (a.c >= 60 || !a.t) return { texto: a.t, numero: null, incerta: false };
  // Algo que ninguém leu com segurança: "?" na planilha, para a pessoa conferir. (Sem leitura nenhuma
  // — um pontinho de sujeira numa célula vazia —, a célula fica vazia.)
  return { texto: "?", numero: null, incerta: true };
}

/* ------------------------------ 4. Pela coluna ------------------------------ */

const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
const chaveDe = (t: string) =>
  semAcento(t)
    .replace(/[_\s]+/g, " ")
    .trim();

/**
 * 4. O consenso da coluna: os textos iguais a menos de acento e de "_"/espaço são o mesmo valor. Num
 * grupo de 3 ou mais, cada palavra fica com o acento da maioria, e um "_" visto em ao menos 2 deles
 * vale para todos. Devolve o texto corrigido de cada texto que muda.
 */
export function consensoDaColuna(textos: string[]): Map<string, string> {
  const grupos = new Map<string, string[]>();
  for (const t of textos) {
    if (!t) continue;
    const k = chaveDe(t);
    const g = grupos.get(k);
    if (g) g.push(t);
    else grupos.set(k, [t]);
  }
  const saida = new Map<string, string>();
  for (const ts of grupos.values()) {
    if (ts.length < 3) continue;
    const partes = ts.map((t) => ({
      palavras: t.split(/[_\s]+/),
      seps: (t.match(/[_\s]+/g) ?? []).map((s) => (s.includes("_") ? "_" : " ")),
    }));
    const n = partes[0]!.palavras.length;
    if (!partes.every((p) => p.palavras.length === n)) continue;
    let canonico = "";
    for (let i = 0; i < n; i++) {
      const cont = new Map<string, number>();
      for (const p of partes) cont.set(p.palavras[i]!, (cont.get(p.palavras[i]!) ?? 0) + 1);
      canonico += [...cont].sort((x, y) => y[1] - x[1])[0]![0];
      if (i + 1 < n) canonico += partes.filter((p) => p.seps[i] === "_").length >= 2 ? "_" : " ";
    }
    for (const t of ts) if (t !== canonico) saida.set(t, canonico);
  }
  return saida;
}

/* --------------------------- 6. A régua do Excel no print --------------------------- */

/** A tabela montada, só o que a régua mexe (o `Secao` de tabela de `tabelas.ts`). */
type TabelaMontada = {
  celulas: string[][];
  regioes: { linha: number; coluna: number; linhas: number; colunas: number }[];
};

/** "A" → 1, "Z" → 26, "AA" → 27; `null` se não for nome de coluna. */
function numeroDaColuna(t: string): number | null {
  const s = t.replace(/\?$/, "").trim();
  if (!/^[A-Z]{1,3}$/.test(s)) return null;
  let n = 0;
  for (const l of s) n = n * 26 + (l.charCodeAt(0) - 64);
  return n;
}

/** Ao menos 3 valores, quase todos (70%) seguidos de 1 em 1. */
function seguidos(valores: (number | null)[]): boolean {
  const lidos = valores.filter((v): v is number => v !== null);
  if (lidos.length < 3 || lidos.length < 0.7 * valores.length) return false;
  let passos = 0;
  for (let i = 1; i < lidos.length; i++) if (lidos[i]! - lidos[i - 1]! === 1) passos++;
  return passos >= 0.7 * (lidos.length - 1);
}

/**
 * 6. O print do Excel muitas vezes leva a régua junto: as letras das colunas (A, B, C…) em cima e os
 * números das linhas (1, 2, 3…) do lado (Imagem → Excel, 01/12/2026). Elas saem da tabela.
 * - A linha de cima sai se, tirado o canto, só tem letras de coluna, e elas vêm em sequência (uma letra
 *   perdida, ou duas numa célula só — "C D", quando a divisa da régua não foi achada —, ainda contam).
 * - A coluna da esquerda sai junto se é de números (as duas réguas aparecem juntas no Excel; os números
 *   podem vir grudados, "6789", quando as divisas dela não foram achadas). Sem a régua de letras em
 *   cima, nada sai: uma coluna "Nº" de verdade (1, 2, 3…) fica.
 */
export function tirarReguaDoExcel<T extends TabelaMontada>(t: T): T {
  const cima = t.celulas[0] ?? [];
  // A primeira célula é o canto (vazio, ou o triângulo lido como alguma coisa).
  const pedacos = cima
    .slice(1)
    .flatMap((c) => c.replace(/\?/g, " ").trim().split(/\s+/))
    .filter((p) => p !== "");
  const letras = pedacos.map(numeroDaColuna);
  if (pedacos.length < 3 || letras.some((n) => n === null)) return t;
  if (!seguidos(letras)) return t;
  const lado = t.celulas
    .slice(1)
    .map((l) => (l[0] ?? "").replace(/\?/g, "").trim())
    .filter((c) => c !== "");
  const numeros = lado.filter((c) => /^\d[\d\s]*$/.test(c)).length;
  const dc = lado.length > 0 && numeros >= 0.7 * lado.length ? 1 : 0;
  const celulas = t.celulas.slice(1).map((l) => l.slice(dc));
  const regioes = t.regioes
    .filter((r) => r.linha + r.linhas > 1 && r.coluna + r.colunas > dc)
    .map((r) => {
      const linha = Math.max(0, r.linha - 1);
      const coluna = Math.max(0, r.coluna - dc);
      return {
        ...r,
        linha,
        coluna,
        linhas: r.linha + r.linhas - 1 - linha,
        colunas: r.coluna + r.colunas - dc - coluna,
      };
    });
  return { ...t, celulas, regioes };
}

/* ----------------------------- 5. O tamanho da letra ----------------------------- */

/** Menos manchas com jeito de letra que isto: não dá para medir. */
const LETRAS_PARA_MEDIR = 12;

/**
 * 5. A altura da letra numa imagem solta, em pixels (Imagem → Excel, 01/12/2026). A imagem não diz em
 * que tamanho a tabela foi impressa — o print da tela tem ~96 dpi, o escaneado ~300, a foto do
 * celular, o que der —, e as regras daqui e de `tabelas.ts` contam em pontos. A medida vem da própria
 * letra: as manchas de tinta com jeito de letra (nem pingo, nem risco, nem a grade inteira), no 70º
 * percentil das alturas — a do número e da maiúscula: no texto corrido, a minúscula baixa ("a", "e",
 * "o") puxaria a mediana para baixo. `null`: letras de menos para medir.
 */
export function alturaDasLetras(img: ImagemCinza): number | null {
  const { largura: w, altura: h, px } = img;
  const visto = new Uint8Array(w * h);
  // Cada pixel entra na pilha uma vez só (é marcado ao entrar): a pilha nunca passa de w × h.
  const pilha = new Int32Array(w * h);
  const alturas: number[] = [];
  for (let inicio = 0; inicio < w * h; inicio++) {
    if (visto[inicio] || px[inicio]! >= TINTA) continue;
    let topo = 0;
    pilha[topo++] = inicio;
    visto[inicio] = 1;
    let x0 = w;
    let x1 = -1;
    let y0 = h;
    let y1 = -1;
    let n = 0;
    while (topo > 0) {
      const i = pilha[--topo]!;
      const x = i % w;
      const y = (i - x) / w;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
          const j = yy * w + xx;
          if (!visto[j] && px[j]! < TINTA) {
            visto[j] = 1;
            pilha[topo++] = j;
          }
        }
      }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    if (bh < 5) continue; // pingo, vírgula, acento, sujeira
    if (bh > 0.8 * h) continue; // a moldura, a grade que ocupa a imagem
    if (bw > 3 * bh) continue; // risco, sublinhado, palavras grudadas
    if (bh > 12 * bw) continue; // linha vertical solta
    if (n < 0.08 * bw * bh) continue; // a grade de uma parte da imagem: só os fios, vazia por dentro
    alturas.push(bh);
  }
  if (alturas.length < LETRAS_PARA_MEDIR) return null;
  alturas.sort((a, b) => a - b);
  return alturas[Math.floor(alturas.length * 0.7)]!;
}

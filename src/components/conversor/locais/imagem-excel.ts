import { gerarXlsx, TIPO_XLSX } from "@/lib/planilha-xlsx";
import { ErroDeConversao, type AoExecutar, type Resultado } from "../tipos";
import { blobDe, liberarCanvas, nomeBase, pararSeCancelado, respirar } from "./arquivos";
import {
  alturaDasLetras,
  apagarBotoesDeFiltro,
  realcarGrade,
  tirarReguaDoExcel,
  type ImagemCinza,
} from "./grade-da-imagem";
import { decodificarImagem } from "./imagem";
import { abrirLeitores, cinzaDoCanvas, lerRegioes, type Leitores } from "./tabela-em-imagem";
import { montarAbas, montarPagina, type RegiaoParaLer } from "./tabelas";

/*
 * Imagem → Excel (01/12/2026): o print ou a foto de uma tabela vira planilha, no computador da pessoa.
 * É a leitura da tabela em imagem do PDF → Excel (`tabela-em-imagem.ts`, calibrada em 23/11/2026),
 * com a imagem solta no lugar da página: a grade vem das linhas da imagem, o Tesseract lê célula por
 * célula, e `tabelas.ts` monta a planilha.
 *
 * O que muda é a medida: no PDF, a página diz quantos pontos a imagem ocupa; aqui não há página, e as
 * regras contam em pontos. A imagem ganha o tamanho em que a letra dela (`alturaDasLetras`) fica com
 * `ALTURA_DA_LETRA_PT`, e daí em diante é tudo igual ao PDF.
 */

/**
 * A altura da letra (a do número e da maiúscula) em pontos, a da tabela do PDF calibrado (um print do
 * Excel encolhido na página). Tem de ficar bem abaixo dos 6 pt que uma linha da grade precisa ter
 * (`COMPRIMENTO_DE_LINHA_PT`): com 6,5 pt (texto de 10 pt), a haste do "l" e do "T" virava linha e
 * era apagada antes do OCR ("Talhão" saía "Ta 1ão" — teste de 01/12/2026).
 */
const ALTURA_DA_LETRA_PT = 4;
/** Sem letras para medir: a letra de um print da tela (Calibri 11 a 96 dpi), em pixels. */
const LETRA_DO_PRINT_PX = 9;
/** A letra é medida numa cópia de até isto de pixels (a foto do celular passa de 12 milhões). */
const PIXELS_PARA_MEDIR = 4_000_000;
/**
 * A escala do desenho que vai para o OCR: a do PDF calibrado (~300 dpi), em que a letra chega com
 * ~17 px. O print é ampliado até ela e o escaneado, reduzido: com a letra de 22 px (o escaneado na
 * escala máxima do PDF → Excel), o Tesseract lia o "T" de "T-01" como "1" (teste de 01/12/2026).
 */
const ESCALA_DO_DESENHO = 300 / 72;
/** O teto de pixels do desenho, o mesmo do PDF → Excel (`regioesParaLer`). */
const PIXELS_MAXIMOS = 36_000_000;

/** Um pedaço da imagem (em pixels dela) desenhado em `largura` × `altura`, em tons de cinza. */
function cinzaDaImagem(
  bitmap: ImageBitmap,
  recorte: { x: number; y: number; largura: number; altura: number },
  largura: number,
  altura: number,
): ImagemCinza {
  const canvas = document.createElement("canvas");
  canvas.width = largura;
  canvas.height = altura;
  try {
    const c = canvas.getContext("2d", { willReadFrequently: true });
    if (!c) throw new ErroDeConversao("O navegador não conseguiu desenhar a imagem.", "CANVAS");
    // O transparente do PNG vira branco: sem fundo, ele seria lido como preto.
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, largura, altura);
    c.imageSmoothingQuality = "high";
    c.drawImage(
      bitmap,
      recorte.x,
      recorte.y,
      recorte.largura,
      recorte.altura,
      0,
      0,
      largura,
      altura,
    );
    return cinzaDoCanvas(c, largura, altura);
  } finally {
    liberarCanvas(canvas);
  }
}

/** Quantos pixels da imagem fazem um ponto: pela altura da letra, ou como print da tela. */
function pixelsPorPonto(bitmap: ImageBitmap): number {
  const { width: w, height: h } = bitmap;
  const f = Math.min(1, Math.sqrt(PIXELS_PARA_MEDIR / (w * h)));
  const largura = Math.max(1, Math.round(w * f));
  const altura = Math.max(1, Math.round(h * f));
  const letra = alturaDasLetras(
    cinzaDaImagem(bitmap, { x: 0, y: 0, largura: w, altura: h }, largura, altura),
  );
  return (letra === null ? LETRA_DO_PRINT_PX : letra / f) / ALTURA_DA_LETRA_PT;
}

export async function imagemParaExcel(arquivos: File[], ao: AoExecutar): Promise<Resultado> {
  const arquivo = arquivos[0]!;
  const bitmap = await decodificarImagem(arquivo);
  let leitores: Leitores | null = null;
  const encerrar = () => leitores?.encerrar();
  ao.sinal?.addEventListener("abort", encerrar, { once: true });
  try {
    pararSeCancelado(ao.sinal);
    const nativa = pixelsPorPonto(bitmap);
    const larguraPt = bitmap.width / nativa;
    const alturaPt = bitmap.height / nativa;
    // A imagem inteira é a "página" e a única região para ler.
    const escala = Math.min(ESCALA_DO_DESENHO, Math.sqrt(PIXELS_MAXIMOS / (larguraPt * alturaPt)));
    const regioes: RegiaoParaLer[] = [
      { x0: 0, y0: 0, x1: larguraPt, y1: alturaPt, pxPorPt: escala, pxPorPtY: escala },
    ];
    ao.progresso(0.05);
    await respirar();

    // Antes da leitura: os botões de filtro saem, e a grade do print (linha cinza, troca de faixa,
    // divisa escondida pela faixa) vira preta, para ser achada como a de bordas.
    const desenhar = async (r: RegiaoParaLer): Promise<ImagemCinza> => {
      const img = cinzaDaImagem(
        bitmap,
        {
          x: r.x0 * nativa,
          y: r.y0 * nativa,
          largura: (r.x1 - r.x0) * nativa,
          altura: (r.y1 - r.y0) * nativa,
        },
        Math.max(1, Math.ceil((r.x1 - r.x0) * r.pxPorPt)),
        Math.max(1, Math.ceil((r.y1 - r.y0) * r.pxPorPtY)),
      );
      return realcarGrade(apagarBotoesDeFiltro(img, ALTURA_DA_LETRA_PT * r.pxPorPt), r.pxPorPt);
    };
    leitores = await abrirLeitores(ao.sinal);
    ao.progresso(0.1);
    const lido = await lerRegioes(desenhar, regioes, leitores, {
      sinal: ao.sinal,
      progresso: (f) => ao.progresso(0.1 + 0.85 * f),
    });
    if (lido.regioes.length === 0) {
      throw new ErroDeConversao(
        `Não consegui ler texto em “${arquivo.name}”. A imagem pode estar sem nitidez.`,
        "SEM_TEXTO",
      );
    }

    // A régua do Excel (A, B, C… em cima; 1, 2, 3… do lado), quando veio no print, sai da tabela.
    const secoes = lido.regioes
      .flatMap((r) => montarPagina(r.trechos, r.tracos, alturaPt).secoes)
      .map((s) => (s.tipo === "tabela" ? tirarReguaDoExcel(s) : s));
    const abas = montarAbas([{ altura: alturaPt, secoes }], "por-pagina");
    const planilha = gerarXlsx(abas.map((a) => ({ ...a, nome: "Tabela", cabecalho: false })));
    ao.progresso(1);

    let resumo = "Lida pelo OCR: confira os números.";
    if (lido.incertas > 0) {
      resumo += ` ${lido.incertas} ${lido.incertas === 1 ? "célula ficou" : "células ficaram"} com “?”.`;
    }
    return {
      arquivos: [{ nome: `${nomeBase(arquivo.name)}.xlsx`, blob: blobDe(planilha, TIPO_XLSX) }],
      resumo,
    };
  } finally {
    ao.sinal?.removeEventListener("abort", encerrar);
    leitores?.encerrar();
    bitmap.close();
  }
}

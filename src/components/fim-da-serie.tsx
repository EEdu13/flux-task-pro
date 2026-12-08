import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, CircleStop, Infinity as SemFim, Loader2, Repeat } from "lucide-react";
import { toast } from "sonner";
import { useEscFecha } from "@/hooks/use-esc-fecha";
import { TravaScroll } from "@/components/trava-scroll";
import { CampoData } from "@/components/campo-data";
import { descreverRecorrencia } from "@/lib/recorrencia";
import {
  EVENTO_FIM_DA_SERIE,
  atalhosDoLimite,
  dataLonga,
  limiteInicial,
  proximaSeContinuar,
  quandoAparece,
  rotuloDeQuandoAparece,
} from "@/lib/fim-da-serie";
import type { Task } from "@/lib/fluxo-types";

/*
 * "Fim da série" (08/12/2026): a janela que pergunta antes de uma recorrente
 * parar de repetir. A conta mora em `lib/fim-da-serie.ts`.
 *
 * - `removendo`: na janela da tarefa, a pessoa concluiu E tirou a repetição na
 *   mesma vez. Nada foi gravado ainda; a escolha decide o que vai.
 * - `acabou`: a ocorrência concluída era a última antes do "repetir até", em
 *   qualquer lugar onde se conclui. Continuar chama `estenderSerie`.
 *
 * Nenhuma opção vem marcada: quem tirou a repetição pode ter feito de
 * propósito, e um Enter apressado não deve decidir por ela.
 */

export type EscolhaDoFimDaSerie = { tipo: "continuar"; ate: string | null } | { tipo: "encerrar" };

type Opcao = "sem-limite" | "ate" | "encerrar";

export function FimDaSerieDialog({
  tarefa,
  modo,
  ocupado = false,
  aoEscolher,
  aoVoltar,
}: {
  /** A tarefa com a série como ela estava (frequência, dias, prazo, "repetir até"). */
  tarefa: Task;
  modo: "removendo" | "acabou";
  ocupado?: boolean;
  aoEscolher: (e: EscolhaDoFimDaSerie) => void;
  /** Só no `removendo`: volta para a janela da tarefa sem salvar. */
  aoVoltar?: () => void;
}) {
  const [opcao, setOpcao] = useState<Opcao | null>(null);
  const [ate, setAte] = useState(() => limiteInicial(tarefa));
  const [atalhos] = useState(() => atalhosDoLimite(tarefa));
  const [semLimite] = useState(() => proximaSeContinuar(tarefa, null));
  const caixaRef = useRef<HTMLDivElement>(null);

  // O Esc no `removendo` volta para a janela da tarefa; no `acabou`, deixa acabar.
  useEscFecha(!ocupado, () =>
    modo === "removendo" ? aoVoltar?.() : aoEscolher({ tipo: "encerrar" }),
  );
  /* O foco vem para cá: a janela da tarefa, embaixo, também escuta o Esc, e
     ignora quando há um `alertdialog` aberto. */
  useEffect(() => caixaRef.current?.focus({ preventScroll: true }), []);

  const proxima =
    opcao === "sem-limite"
      ? semLimite
      : opcao === "ate" && ate
        ? proximaSeContinuar(tarefa, ate)
        : null;
  const ateCurto = opcao === "ate" && !!ate && !proxima;
  const pode = !ocupado && !!opcao && (opcao !== "ate" || (!!ate && !ateCurto));

  const regra = descreverRecorrencia({ ...tarefa, dueDate: tarefa.dueDate ?? undefined });
  const limiteAntigo = tarefa.recurringUntil
    ? new Date(tarefa.recurringUntil).toLocaleDateString("pt-BR")
    : null;

  const confirmar = () => {
    if (!pode || !opcao) return;
    aoEscolher(
      opcao === "encerrar"
        ? { tipo: "encerrar" }
        : { tipo: "continuar", ate: opcao === "ate" ? ate : null },
    );
  };

  const rotuloDoBotao =
    modo === "removendo"
      ? opcao === "encerrar"
        ? "Concluir e encerrar"
        : "Concluir e continuar"
      : opcao === "encerrar"
        ? "Deixar acabar"
        : "Estender a série";

  return (
    // z-440: acima da janela da tarefa (420) e abaixo do calendário do CampoData (450).
    <div
      className="fixed inset-0 z-440 grid place-items-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <TravaScroll />
      <div
        ref={caixaRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="fim-da-serie-titulo"
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl outline-none"
      >
        <div className="flex items-start gap-3 border-b border-border bg-gradient-to-r from-sky-500/10 via-sky-500/5 to-transparent p-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-300">
            <Repeat className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="fim-da-serie-titulo" className="text-sm font-semibold">
              {modo === "removendo" ? "Encerrar a série?" : "Esta era a última da série"}
            </h2>
            <p className="truncate text-[11px] text-muted-foreground" title={tarefa.title}>
              {tarefa.title}
            </p>
          </div>
        </div>

        <div className="space-y-3 overflow-y-auto p-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {modo === "removendo" ? (
              <>
                Esta tarefa repete{" "}
                <strong className="text-foreground">{regra.toLowerCase()}</strong>. Concluir sem a
                repetição faz desta a última: a próxima não será criada.
              </>
            ) : (
              <>
                Esta tarefa repetia{" "}
                <strong className="text-foreground">{regra.toLowerCase()}</strong>
                {limiteAntigo && (
                  <>
                    {" "}
                    até <strong className="text-foreground">{limiteAntigo}</strong>
                  </>
                )}
                . Com esta conclusão a série acabou: nenhuma nova será criada.
              </>
            )}
          </p>

          <div role="radiogroup" aria-label="O que fazer com a série" className="space-y-2">
            <Opcao
              marcada={opcao === "sem-limite"}
              aoMarcar={() => setOpcao("sem-limite")}
              icone={<SemFim className="h-4 w-4" />}
              titulo="Continuar repetindo"
              detalhe="Sem data para acabar."
            />
            <Opcao
              marcada={opcao === "ate"}
              aoMarcar={() => setOpcao("ate")}
              icone={<CalendarClock className="h-4 w-4" />}
              titulo="Continuar até uma data"
              detalhe="Repete até o dia escolhido e então para."
            >
              {opcao === "ate" && (
                <div className="mt-2 space-y-1.5">
                  <CampoData
                    value={ate}
                    onChange={setAte}
                    formato="longo"
                    placeholder="Repetir até…"
                    aria-label="Repetir até"
                    className="w-full px-3 py-1.5 text-sm"
                  />
                  {atalhos.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {atalhos.map((a) => (
                        <button
                          key={a.rotulo}
                          type="button"
                          onClick={() => setAte(a.dia)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                            ate === a.dia
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border bg-card hover:border-primary/50"
                          }`}
                        >
                          {a.rotulo}
                        </button>
                      ))}
                    </div>
                  )}
                  {ateCurto && semLimite && (
                    <p className="text-[11px] text-destructive">
                      A próxima seria em {semLimite.toLocaleDateString("pt-BR")}: escolha essa data
                      ou uma depois dela.
                    </p>
                  )}
                </div>
              )}
            </Opcao>
            <Opcao
              marcada={opcao === "encerrar"}
              aoMarcar={() => setOpcao("encerrar")}
              icone={<CircleStop className="h-4 w-4" />}
              titulo={modo === "removendo" ? "Encerrar a série" : "Deixar acabar"}
              detalhe="Esta foi a última. Nenhuma nova será criada."
            />
          </div>

          {/* A resposta para o "ela volta quando?": o dia da próxima e o dia em
              que ela entra na lista, que não são o mesmo. */}
          {proxima && tarefa.dueDate && (
            <p className="rounded-md bg-sky-500/[0.07] px-3 py-2 text-[12px] leading-relaxed text-sky-800 dark:text-sky-200">
              A próxima é para <strong>{dataLonga(proxima)}</strong> e aparece na lista{" "}
              <strong>
                {rotuloDeQuandoAparece(quandoAparece(proxima, tarefa.dueDate, !!tarefa.inPack))}
              </strong>
              .
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border p-3">
          {modo === "removendo" && (
            <button
              type="button"
              onClick={aoVoltar}
              disabled={ocupado}
              className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-50"
            >
              Voltar
            </button>
          )}
          <button
            type="button"
            onClick={confirmar}
            disabled={!pode}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:brightness-110 disabled:opacity-50"
          >
            {ocupado && <Loader2 className="h-4 w-4 animate-spin" />}
            {opcao ? rotuloDoBotao : "Escolha uma opção"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Opcao({
  marcada,
  aoMarcar,
  icone,
  titulo,
  detalhe,
  children,
}: {
  marcada: boolean;
  aoMarcar: () => void;
  icone: ReactNode;
  titulo: string;
  detalhe: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={`rounded-md border p-3 transition ${
        marcada
          ? "border-primary bg-primary/5"
          : "border-border bg-secondary/40 hover:border-primary/40"
      }`}
    >
      <button
        type="button"
        role="radio"
        aria-checked={marcada}
        onClick={aoMarcar}
        className="flex w-full items-start gap-2.5 text-left"
      >
        <span
          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
            marcada ? "border-primary" : "border-muted-foreground/50"
          }`}
        >
          {marcada && <span className="h-2 w-2 rounded-full bg-primary" />}
        </span>
        <span className="text-muted-foreground">{icone}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{titulo}</span>
          <span className="block text-[11px] text-muted-foreground">{detalhe}</span>
        </span>
      </button>
      {children}
    </div>
  );
}

/**
 * Montada uma vez, na raiz: abre o aviso quando a última ocorrência antes do
 * "repetir até" é concluída (`avisarFimDaSerie`, chamado pela store) e estende
 * a série no servidor se a pessoa pedir.
 *
 * Fila, porque concluir o pack do dia pode encerrar três séries em sequência:
 * uma janela de cada vez, na ordem.
 */
export function PortaDoFimDaSerie() {
  const [fila, setFila] = useState<Task[]>([]);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    const abrir = (e: Event) => {
      const t = (e as CustomEvent<Task>).detail;
      if (!t) return;
      setFila((f) => (f.some((x) => x.id === t.id) ? f : [...f, t]));
    };
    window.addEventListener(EVENTO_FIM_DA_SERIE, abrir);
    return () => window.removeEventListener(EVENTO_FIM_DA_SERIE, abrir);
  }, []);

  const atual = fila[0];
  if (!atual) return null;
  const seguir = () => setFila((f) => f.slice(1));

  const escolher = async (e: EscolhaDoFimDaSerie) => {
    if (e.tipo === "encerrar") return seguir();
    setOcupado(true);
    try {
      const { estenderSerie } = await import("@/lib/tarefas.functions");
      const r = await estenderSerie({ data: { id: atual.id, ate: e.ate } });
      toast.success("Série estendida", {
        description: `A próxima é para ${dataLonga(new Date(r.proxima))} e aparece na lista ${rotuloDeQuandoAparece(new Date(r.aparece))}.`,
      });
      // A lista relê agora: a próxima pode ser para hoje, e o "repetir até" mudou.
      window.dispatchEvent(new CustomEvent("fluxo:sincronizar"));
      seguir();
    } catch (err) {
      toast.error("A série não foi estendida", { description: (err as Error)?.message });
    } finally {
      setOcupado(false);
    }
  };

  return (
    <FimDaSerieDialog
      key={atual.id}
      tarefa={atual}
      modo="acabou"
      ocupado={ocupado}
      aoEscolher={(e) => void escolher(e)}
    />
  );
}

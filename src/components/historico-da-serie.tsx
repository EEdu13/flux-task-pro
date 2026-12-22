import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, History } from "lucide-react";
import { AttachmentList } from "@/components/attachment-list";
import { UserAvatar } from "@/components/user-avatar";
import type { User } from "@/lib/fluxo-types";
import type { OcorrenciaAnterior } from "@/lib/historico-da-serie.functions";
import { EVENTO_HISTORICO, type DetalheDoHistorico } from "@/lib/historico-eventos";

type Estado = {
  /** De qual tarefa é a lista: a janela troca de tarefa sem desmontar. */
  tarefaId: string | null;
  ocorrencias: OcorrenciaAnterior[];
  temMais: boolean;
  carregando: boolean;
  falhou: boolean;
};

const VAZIO: Estado = {
  tarefaId: null,
  ocorrencias: [],
  temMais: false,
  carregando: false,
  falhou: false,
};

export type HistoricoDaSerie = Estado & { carregarMais: () => void };

/**
 * As ocorrências anteriores de uma recorrente com "manter o histórico" (22/12/2026).
 * Uma busca só para as três seções da janela (anexos, comentários e Timeline).
 * `tarefaId` nulo = nada a mostrar.
 *
 * Fica FORA da store de propósito: em `task.attachments` o arquivo antigo
 * valeria como comprovante desta ocorrência.
 */
export function useHistoricoDaSerie(tarefaId: string | null): HistoricoDaSerie {
  const [estado, setEstado] = useState<Estado>(VAZIO);
  // Cada busca nova invalida a que ainda está no ar.
  const rodadaRef = useRef(0);

  const buscar = useCallback(async (id: string, antes: OcorrenciaAnterior[]) => {
    const minha = ++rodadaRef.current;
    setEstado((e) => ({
      ...(e.tarefaId === id ? e : VAZIO),
      tarefaId: id,
      carregando: true,
      falhou: false,
    }));
    try {
      const { carregarHistoricoDaSerie } = await import("@/lib/historico-da-serie.functions");
      const r = await carregarHistoricoDaSerie({ data: { tarefaId: id, pular: antes.length } });
      if (minha !== rodadaRef.current) return;
      setEstado({
        tarefaId: id,
        ocorrencias: [...antes, ...r.ocorrencias],
        temMais: r.temMais,
        carregando: false,
        falhou: false,
      });
    } catch (e) {
      console.warn("[fluxo] histórico da série não veio:", (e as Error)?.message);
      if (minha === rodadaRef.current) {
        setEstado((s) => ({ ...s, carregando: false, falhou: true }));
      }
    }
  }, []);

  useEffect(() => {
    if (!tarefaId) {
      rodadaRef.current++;
      setEstado(VAZIO);
      return;
    }
    void buscar(tarefaId, []);
    /* Marcar a caixa, salvar e reabrir logo em seguida: a gravação pode chegar
       ao banco depois desta busca. O aviso dela refaz a leitura. */
    const aoGravar = (e: Event) => {
      const id = (e as CustomEvent<DetalheDoHistorico>).detail?.tarefaId;
      if (id?.toLowerCase() === tarefaId.toLowerCase()) void buscar(tarefaId, []);
    };
    window.addEventListener(EVENTO_HISTORICO, aoGravar);
    return () => window.removeEventListener(EVENTO_HISTORICO, aoGravar);
  }, [tarefaId, buscar]);

  const { ocorrencias } = estado;
  const carregarMais = useCallback(() => {
    if (tarefaId) void buscar(tarefaId, ocorrencias);
  }, [tarefaId, ocorrencias, buscar]);

  return { ...(estado.tarefaId === tarefaId ? estado : VAZIO), carregarMais };
}

const dia = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");
const diaEHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

type Parte = "anexos" | "comentarios" | "timeline";

const quantos = (o: OcorrenciaAnterior, parte: Parte) =>
  parte === "anexos"
    ? o.attachments.length
    : parte === "comentarios"
      ? o.comments.length
      : o.activity.length;

/**
 * "Das vezes anteriores": o conteúdo antigo de UMA seção, em grupos por
 * ocorrência, da mais nova para a mais antiga. Só leitura.
 */
export function DasVezesAnteriores({
  historico,
  parte,
  users,
}: {
  historico: HistoricoDaSerie;
  parte: Parte;
  users: User[];
}) {
  const { ocorrencias, temMais, carregando, falhou, carregarMais } = historico;
  // A Timeline é a mais comprida e a menos procurada: começa fechada.
  const [aberto, setAberto] = useState(parte !== "timeline");

  const grupos = ocorrencias.filter((o) => quantos(o, parte) > 0);
  const total = grupos.reduce((n, o) => n + quantos(o, parte), 0);
  if (grupos.length === 0 && !temMais && !falhou) return null;

  const nomeDe = (id: string) => users.find((u) => u.id === id)?.name ?? "outra pessoa";

  return (
    <div className="mt-3 rounded-md border border-dashed border-border bg-background/40">
      <button
        type="button"
        onClick={() => setAberto((a) => !a)}
        aria-expanded={aberto}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 text-muted-foreground transition ${aberto ? "rotate-90" : ""}`}
        />
        <History className="h-3.5 w-3.5 text-muted-foreground" />
        Das vezes anteriores
        <span className="text-[11px] font-normal text-muted-foreground">
          ({total}
          {temMais ? "+" : ""})
        </span>
      </button>

      {aberto && (
        <div className="space-y-4 border-t border-dashed border-border px-3 py-3">
          {grupos.map((o) => (
            <div key={o.id}>
              <p className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
                {o.prazo ? `Prazo ${dia(o.prazo)}` : "Sem prazo"} ·{" "}
                {o.concluidaEm ? `concluída ${dia(o.concluidaEm)}` : "não concluída"}
              </p>

              {parte === "anexos" && <AttachmentList items={o.attachments} />}

              {parte === "comentarios" && (
                <ul className="space-y-2">
                  {o.comments.map((c) => {
                    const u = users.find((x) => x.id === c.userId);
                    return (
                      <li key={c.id} className="flex gap-2">
                        <UserAvatar
                          nome={u?.name ?? ""}
                          iniciais={u?.avatar ?? ""}
                          className="h-6 w-6 text-[9px]"
                        />
                        <div className="min-w-0 flex-1 rounded-md border border-border bg-background/60 px-3 py-2">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-medium">{nomeDe(c.userId)}</span>
                            <span className="text-muted-foreground">{diaEHora(c.at)}</span>
                          </div>
                          {c.text && (
                            <div className="mt-1 whitespace-pre-wrap break-words text-sm">
                              {c.text}
                            </div>
                          )}
                          {c.attachments.length > 0 && (
                            <div className="mt-2">
                              <AttachmentList items={c.attachments} />
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {parte === "timeline" && (
                <ul className="space-y-1">
                  {o.activity.map((a) => (
                    <li key={a.id} className="text-xs">
                      <span className="font-medium">{nomeDe(a.userId)}</span>{" "}
                      <span className="text-muted-foreground">
                        {/* O servidor grava `{pessoa:<id>}` no lugar do nome. */}
                        {a.text.replace(/\{pessoa:(\d+)\}/g, (_, id: string) => nomeDe(id))}
                      </span>{" "}
                      <span className="text-muted-foreground/70">· {diaEHora(a.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}

          {falhou && (
            <p className="text-[11px] text-destructive">
              Não foi possível carregar as vezes anteriores.
            </p>
          )}
          {(temMais || falhou) && (
            <button
              type="button"
              disabled={carregando}
              onClick={carregarMais}
              className="text-[11px] font-medium text-primary hover:underline disabled:opacity-60"
            >
              {carregando ? "Carregando…" : falhou ? "Tentar de novo" : "Carregar mais antigas"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

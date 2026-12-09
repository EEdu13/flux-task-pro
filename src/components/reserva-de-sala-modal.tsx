import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Loader2,
  Pencil,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/user-avatar";
import { TravaScroll } from "@/components/trava-scroll";
import { useFluxo } from "@/lib/fluxo-store";
import { dataParaIso, isoParaData } from "@/lib/data-iso";
import {
  EXPEDIENTE,
  PASSO,
  emHora,
  emMinutos,
  instanteDe,
  podeAlterarReserva,
} from "@/lib/horario-de-sala";
import { nomeCurto } from "@/lib/nome-curto";
import { nomeComparavel } from "@/lib/compromisso";
import type { User } from "@/lib/fluxo-types";
import {
  cancelarReservaDeSala,
  editarReservaDeSala,
  listarAgendaDeSalas,
  listarSalasDeReuniao,
  reservarSalaDeReuniao,
  type ReservaDeSala,
  type SalaDeReuniao,
} from "@/lib/reservas-sala.functions";

/* Reserva das SALAS FÍSICAS de reunião — Sala Maior e Sala Menor.
 *
 * Não confundir com `/salas`, que são as salas de voz e vídeo do LiveKit. São
 * coisas diferentes com o mesmo nome em português, e por isso tudo aqui fala em
 * "reserva de sala", nunca só em "sala".
 *
 * É um modal, e não uma página, porque reservar sala interrompe outra coisa: a
 * pessoa está numa tarefa, combina uma reunião e volta para onde estava. Uma
 * rota tiraria ela do lugar e pediria o caminho de volta.
 *
 * Quem guarda a reserva é o Agendador; aqui só existe a tela. A grade da
 * esquerda não é enfeite: é ela que impede escolher um horário que vai bater
 * conflito na hora de gravar — sem ela, o choque só apareceria depois de
 * tentar, e o Agendador é a única autoridade sobre isso.
 */

const EVENTO = "fluxo:reserva-sala-open";

/** Disparado depois que uma reserva é criada, alterada ou cancelada no
 *  Agendador, com `{ dia }` no detalhe. Quem mostra reservas (o calendário, a
 *  agenda do dia) relê ao ouvir. */
export const RESERVAS_MUDARAM = "fluxo:reservas-de-sala-mudaram";

const avisarMudanca = (dia: string) =>
  window.dispatchEvent(new CustomEvent(RESERVAS_MUDARAM, { detail: { dia } }));

/** Disparado quando o modal fecha. A agenda do dia, que fica aberta por baixo,
 *  usa para voltar a responder ao Esc — ver `AgendaDoDia`. */
export const RESERVA_FECHADA = "fluxo:reserva-sala-fechada";

/** Sala e horário já escolhidos ao abrir, como quando a agenda do dia oferece
 *  uma janela livre. Chegam marcados na grade; a pessoa ainda pode mudar. */
export interface EscolhaDeHorario {
  salaId: number;
  inicio: string;
  fim: string;
}

interface PedidoDeAbertura {
  dia?: string;
  escolha?: EscolhaDeHorario;
  /** A reserva a alterar; só chega aqui se `podeAlterarReserva` deixou. */
  editar?: ReservaDeSala;
}

/**
 * Abre o modal de onde for — o raio, a paleta de comandos, o calendário.
 *
 * Com `existente` (o clique numa reserva que já existe, 09/12/2026): abre a
 * alteração dela quando `podeAlterarReserva` deixa; senão, o dia dela, como
 * sempre foi.
 */
export function abrirReservaDeSala(
  dia?: string,
  escolha?: EscolhaDeHorario,
  existente?: ReservaDeSala,
) {
  if (typeof window === "undefined") return;
  const editar = existente && podeAlterarReserva(existente) ? existente : undefined;
  window.dispatchEvent(
    new CustomEvent<PedidoDeAbertura>(EVENTO, {
      detail: { dia: existente?.data ?? dia, escolha, editar },
    }),
  );
}

/** Altura de cada passo de 30 min na grade (o passo e o expediente vêm de
 *  `horario-de-sala`, que a agenda do dia também usa). */
const ALTURA_PASSO = 28;

/* -------------------------------- Erros -------------------------------- */

interface FalhaDoAgendador {
  motivo?: string;
  codigo?: string;
  message?: string;
  conflito?: { inicio: string; fim: string; responsavel: string };
}

/**
 * O `AgendadorError` atravessa o server function com as próprias propriedades
 * intactas — o seroval copia todas ao serializar —, mas NÃO como instância da
 * classe: `instanceof` daria falso, e a classe mora num `.server.ts` que o
 * cliente não pode nem importar. Por isso a leitura é pela forma do objeto.
 *
 * E é pelo `motivo`, nunca pelo texto: a mensagem nasce do Flask do outro lado
 * e pode ser reescrita lá sem ninguém avisar aqui.
 */
function lerFalha(e: unknown): FalhaDoAgendador {
  return (e ?? {}) as FalhaDoAgendador;
}

function mensagemDaFalha(e: unknown): string {
  const f = lerFalha(e);
  switch (f.motivo) {
    case "conflito":
      return f.conflito
        ? `Já reservada das ${f.conflito.inicio} às ${f.conflito.fim} por ${nomeCurto(f.conflito.responsavel)}.`
        : "Alguém pegou a sala nesse horário.";
    case "alterada_por_outro":
      return "Outra tela mexeu nesta reserva agora mesmo. A tela foi atualizada: confira e tente de novo.";
    case "sem_acesso":
      return "Seu usuário não tem acesso ao Agendador. Fale com a TI — não dá para resolver por aqui.";
    case "sem_permissao":
      return "Só quem reservou (ou para quem a reserva é) pode alterar ou cancelar.";
    case "encerrada":
      return "Essa reunião já terminou e não dá mais para mexer nela.";
    case "nao_encontrada":
      return "Essa reserva não existe mais — pode ter sido cancelada por outra tela.";
    case "nao_suportado":
      return "O Agendador ainda não aceita alterar ou cancelar pelo CONECTA. Por enquanto, faça pelo Agendador.";
    case "credenciais":
      return "Sua sessão expirou. Entre novamente.";
    case "indisponivel":
      return "O Agendador não respondeu. Tente de novo em instantes.";
    case "invalido":
      /* O único caso em que a mensagem de lá serve: ela diz QUAL campo foi
         recusado, e isso o `motivo` sozinho não conta. */
      return f.message || "Data, horário ou sala recusados.";
    default:
      return f.message || "Não foi possível falar com o Agendador.";
  }
}

/* ------------------------------ Casca do modal ------------------------------ */

/**
 * Montado uma vez pelo `FluxoLayout`; quem abre é o evento.
 *
 * Portal para o `body` porque o raio das ações rápidas mora dentro de um
 * contêiner animado com `transform`, e `fixed` dentro de um elemento
 * transformado passa a ser relativo a ele — o modal abriria preso no canto.
 */
export function ReservaDeSalaModal() {
  const [pedido, setPedido] = useState<{
    dia: string;
    escolha?: EscolhaDeHorario;
    editar?: ReservaDeSala;
  } | null>(null);

  useEffect(() => {
    const aoAbrir = (e: Event) => {
      const detalhe = (e as CustomEvent<PedidoDeAbertura>).detail;
      setPedido({
        dia: detalhe?.dia ?? dataParaIso(new Date()),
        escolha: detalhe?.escolha,
        editar: detalhe?.editar,
      });
    };
    window.addEventListener(EVENTO, aoAbrir);
    return () => window.removeEventListener(EVENTO, aoAbrir);
  }, []);

  const fechar = () => {
    setPedido(null);
    window.dispatchEvent(new Event(RESERVA_FECHADA));
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {pedido !== null && (
        <ReservaAberta
          key="reserva-sala"
          diaInicial={pedido.dia}
          escolhaInicial={pedido.escolha}
          reservaInicial={pedido.editar}
          aoFechar={fechar}
        />
      )}
    </AnimatePresence>,
    document.body,
  );
}

/* ------------------------------ O modal aberto ------------------------------ */

/** Montado só enquanto aberto: fechar desmonta, e desmontar zera o formulário
 *  e garante que a agenda seja relida na próxima abertura, em vez de mostrar o
 *  que estava na tela da última vez. */
function ReservaAberta({
  diaInicial,
  escolhaInicial,
  reservaInicial,
  aoFechar,
}: {
  diaInicial: string;
  escolhaInicial?: EscolhaDeHorario;
  reservaInicial?: ReservaDeSala;
  aoFechar: () => void;
}) {
  const { users, currentUser } = useFluxo();

  /* A reserva a alterar vira formulário uma vez, na abertura. */
  const [inicial] = useState(() =>
    reservaInicial
      ? formularioDaReserva(reservaInicial, semODono(reservaInicial, users, currentUser))
      : null,
  );

  const [dia, setDia] = useState(diaInicial);
  const [salas, setSalas] = useState<SalaDeReuniao[]>([]);
  const [reservas, setReservas] = useState<ReservaDeSala[]>([]);
  const [carregandoSalas, setCarregandoSalas] = useState(true);
  const [carregandoAgenda, setCarregandoAgenda] = useState(false);
  const [falhaGeral, setFalhaGeral] = useState<string | null>(null);

  /* Alterando (09/12/2026): a reserva como o Agendador a tem, para saber o que
     mudou e mandar só isso. `null` é reserva nova. */
  const [editando, setEditando] = useState<ReservaDeSala | null>(reservaInicial ?? null);

  /* De quem é a reserva aberta, e quem dá para escolher em "Para quem" e nos
     convidados — ver `semODono`. */
  const dono = useMemo(
    () => donoDaReserva(editando, users, currentUser),
    [editando, users, currentUser],
  );
  const outros = useMemo(() => users.filter((u) => u.id !== dono?.id), [users, dono]);
  /** Alterando a reserva de outra pessoa: a tela diz de quem é, e o "Para mim" muda de nome. */
  const deOutraPessoa = !!editando && dono?.id !== currentUser.id;

  /** O "Para quem" com que a alteração abriu: só vai ao Agendador se mudar. */
  const [paraInicial, setParaInicial] = useState(inicial?.paraQuem ?? "");
  const [confirmandoCancelar, setConfirmandoCancelar] = useState(false);

  const [salaId, setSalaId] = useState<number | null>(
    inicial?.salaId ?? escolhaInicial?.salaId ?? null,
  );
  const [inicio, setInicio] = useState(inicial?.inicio ?? escolhaInicial?.inicio ?? "");
  const [fim, setFim] = useState(inicial?.fim ?? escolhaInicial?.fim ?? "");
  const [motivo, setMotivo] = useState(inicial?.motivo ?? "");
  const [paraQuem, setParaQuem] = useState(inicial?.paraQuem ?? "");
  const [participantes, setParticipantes] = useState<string[]>(inicial?.participantes ?? []);
  const [buscaPessoa, setBuscaPessoa] = useState("");
  /** O que está gravando agora; enquanto isso, nada mais sai e o Esc não fecha. */
  const [enviando, setEnviando] = useState<"gravar" | "cancelar" | null>(null);

  /* Esc fecha — menos enquanto grava, que é quando fechar deixaria a pessoa
     sem saber se a reserva entrou ou não. */
  useEffect(() => {
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || enviando) return;
      e.preventDefault();
      e.stopPropagation();
      // Com a pergunta do cancelamento aberta, o Esc desiste só dela.
      if (confirmandoCancelar) setConfirmandoCancelar(false);
      else aoFechar();
    };
    window.addEventListener("keydown", aoTeclar, true);
    return () => window.removeEventListener("keydown", aoTeclar, true);
  }, [enviando, confirmandoCancelar, aoFechar]);

  useEffect(() => {
    let vivo = true;
    listarSalasDeReuniao()
      .then((r) => {
        if (!vivo) return;
        setSalas(r.salas);
        setSalaId((atual) => atual ?? r.salas[0]?.id ?? null);
      })
      .catch((e) => vivo && setFalhaGeral(mensagemDaFalha(e)))
      .finally(() => {
        if (vivo) setCarregandoSalas(false);
      });
    return () => {
      vivo = false;
    };
  }, []);

  const recarregarAgenda = useCallback(async () => {
    setCarregandoAgenda(true);
    try {
      const r = await listarAgendaDeSalas({ data: { data: dia } });
      setReservas(r.reservas);
      setFalhaGeral(null);
    } catch (e) {
      setReservas([]);
      setFalhaGeral(mensagemDaFalha(e));
    } finally {
      setCarregandoAgenda(false);
    }
  }, [dia]);

  useEffect(() => {
    void recarregarAgenda();
  }, [recarregarAgenda]);

  /* A janela do dia começa no expediente e ESTICA para caber o que já existe.
     Uma reserva às 6h não pode ficar escondida acima da grade: quem não a vê
     escolhe por cima dela e só descobre no conflito. */
  const janela = useMemo(() => {
    let de = EXPEDIENTE.de;
    let ate = EXPEDIENTE.ate;
    for (const r of reservas) {
      de = Math.min(de, Math.floor(emMinutos(r.inicio) / PASSO) * PASSO);
      ate = Math.max(ate, Math.ceil(emMinutos(r.fim) / PASSO) * PASSO);
    }
    return { de, ate };
  }, [reservas]);

  const marcas = useMemo(() => {
    const out: number[] = [];
    for (let m = janela.de; m < janela.ate; m += PASSO) out.push(m);
    return out;
  }, [janela]);

  /* Alterando, a própria reserva sai da conta: senão ela "ocuparia" o horário
     dela mesma, e mover 14:00–15:00 para 14:30–15:30 daria choque com ela. Sai
     também da grade — quem a mostra, no horário novo, é a seleção tracejada. */
  const outrasReservas = useMemo(
    () => (editando ? reservas.filter((r) => r.id !== editando.id) : reservas),
    [reservas, editando],
  );

  const ocupado = useCallback(
    (sid: number, de: number, ate: number) =>
      outrasReservas.some(
        (r) => r.sala_id === sid && emMinutos(r.inicio) < ate && de < emMinutos(r.fim),
      ),
    [outrasReservas],
  );

  /* Reunião em andamento (regra do Agendador, 09/12/2026): o término, a sala e
     os dados mudam; o dia e o início, não — lá isso volta 400. A tela trava
     antes, para a pessoa não montar uma alteração que vai ser recusada. */
  const jaComecou = useMemo(() => {
    if (!editando) return false;
    const de = instanteDe(editando.data, editando.inicio);
    return de !== null && de <= Date.now();
  }, [editando]);

  /* Clicar na grade é o caminho principal de escolher horário — os campos de
     hora existem para ajuste fino, não para descobrir o que está livre.

     Clicar num slot depois do início ESTENDE a seleção, e a extensão é
     recusada se ela fosse atravessar uma reserva. É isso que torna impossível
     montar pela grade um horário que o Agendador vai recusar. */
  const clicarSlot = (sid: number, minuto: number) => {
    if (ocupado(sid, minuto, minuto + PASSO)) return;
    if (editando && jaComecou) {
      /* Em andamento, o início fica onde está: o clique escolhe só o novo
         término — e, noutra coluna, a sala nova —, desde que o trecho inteiro,
         do início ao término, esteja livre lá. */
      const de = emMinutos(editando.inicio);
      const novoFim = minuto + PASSO;
      if (dia !== editando.data || novoFim <= de || ocupado(sid, de, novoFim)) return;
      setSalaId(sid);
      setInicio(editando.inicio);
      setFim(emHora(novoFim));
      return;
    }
    const estendendo = sid === salaId && inicio && fim && minuto >= emMinutos(inicio);
    if (!estendendo) {
      setSalaId(sid);
      setInicio(emHora(minuto));
      setFim(emHora(minuto + PASSO));
      return;
    }
    const novoFim = minuto + PASSO;
    if (ocupado(sid, emMinutos(inicio), novoFim)) return;
    setFim(emHora(novoFim));
  };

  const escolhaCompleta =
    salaId !== null && !!inicio && !!fim && emMinutos(inicio) < emMinutos(fim);

  /* O choque também é recalculado a partir dos campos de hora, e não só da
     grade: dá para digitar 14:00–15:00 em cima de uma reserva existente. */
  const choque = useMemo(() => {
    if (!escolhaCompleta || salaId === null) return undefined;
    return outrasReservas.find(
      (r) =>
        r.sala_id === salaId &&
        emMinutos(r.inicio) < emMinutos(fim) &&
        emMinutos(inicio) < emMinutos(r.fim),
    );
  }, [escolhaCompleta, salaId, outrasReservas, inicio, fim]);

  /* Reserva nova não começa no passado. Alterando, a regra afrouxa num ponto:
     uma reunião em andamento pode ganhar mais tempo ou trocar de sala sem
     mexer no início, que já passou. O que nunca vale é terminar no passado. */
  const noPassado = useMemo(() => {
    if (!escolhaCompleta) return false;
    const de = instanteDe(dia, inicio);
    const ate = instanteDe(dia, fim);
    if (de === null || ate === null) return false;
    if (ate <= Date.now()) return true;
    const inicioMudou = !editando || dia !== editando.data || inicio !== editando.inicio;
    return inicioMudou && de < Date.now();
  }, [escolhaCompleta, dia, inicio, fim, editando]);

  /** Em andamento, com o dia ou o início mexidos — o que o Agendador recusa. */
  const inicioTravado =
    !!editando && jaComecou && (dia !== editando.data || inicio !== editando.inicio);

  /* O que mudou na reserva que está sendo alterada — só isso vai ao Agendador.
     Um convidado fora da lista do CONECTA continua em `participantes` sem
     aparecer na tela, e volta como estava; o "Para quem" só vai se mexido. */
  const mudanca = useMemo(() => {
    if (!editando) return null;
    const m: {
      janela?: { data: string; inicio: string; fim: string };
      salaId?: number;
      motivo?: string;
      participantesIam?: number[];
      para?: { iamId: number | null; nome: string };
    } = {};
    if (dia !== editando.data || inicio !== editando.inicio || fim !== editando.fim) {
      m.janela = { data: dia, inicio, fim };
    }
    if (salaId !== null && salaId !== editando.sala_id) m.salaId = salaId;
    if (motivo.trim() !== (editando.motivo ?? "").trim()) m.motivo = motivo.trim();
    const comoEstava = (editando.participantes_iam ?? []).map(String).sort().join(",");
    if ([...participantes].sort().join(",") !== comoEstava) {
      m.participantesIam = participantes.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    }
    if (paraQuem !== paraInicial) {
      const alvo = outros.find((u) => u.id === paraQuem);
      const id = alvo ? Number(alvo.id) : Number.NaN;
      m.para = { iamId: Number.isInteger(id) ? id : null, nome: alvo?.name ?? "" };
    }
    return m;
  }, [editando, dia, inicio, fim, salaId, motivo, participantes, paraQuem, paraInicial, outros]);

  const nadaMudou = mudanca !== null && Object.keys(mudanca).length === 0;

  const convidaveis = useMemo(() => {
    const q = buscaPessoa.trim().toLowerCase();
    return q ? outros.filter((u) => u.name.toLowerCase().includes(q)) : outros;
  }, [outros, buscaPessoa]);

  const alternarParticipante = (id: string) =>
    setParticipantes((atual) =>
      atual.includes(id) ? atual.filter((x) => x !== id) : [...atual, id],
    );

  const andarDias = (passos: number) => {
    const d = isoParaData(dia) ?? new Date();
    d.setDate(d.getDate() + passos);
    setDia(dataParaIso(d));
  };

  const impedimento = !escolhaCompleta
    ? "Escolha um horário na grade ao lado."
    : inicioTravado
      ? `A reunião já começou: o início fica ${diaCurto(editando.data)} às ${editando.inicio}. Dá para mudar o término, a sala e os dados.`
      : choque
        ? `Esse horário bate com "${choque.motivo}", das ${choque.inicio} às ${choque.fim}.`
        : noPassado
          ? "Esse horário já passou."
          : !motivo.trim()
            ? "Escreva o motivo da reunião."
            : nadaMudou
              ? "Mude o horário, a sala ou os dados para salvar."
              : null;

  /** Volta o formulário para reserva nova, mantendo a sala escolhida. */
  const limparFormulario = () => {
    setMotivo("");
    setParticipantes([]);
    setParaQuem("");
    setInicio("");
    setFim("");
  };

  /** Clicar, na grade, numa reserva que o Agendador deixa alterar passa a alterá-la. */
  const comecarAlteracao = (r: ReservaDeSala) => {
    const f = formularioDaReserva(r, semODono(r, users, currentUser));
    setEditando(r);
    setParaInicial(f.paraQuem);
    setConfirmandoCancelar(false);
    setSalaId(f.salaId);
    setInicio(f.inicio);
    setFim(f.fim);
    setMotivo(f.motivo);
    setParaQuem(f.paraQuem);
    setParticipantes(f.participantes);
    setDia(r.data);
  };

  const sairDaAlteracao = () => {
    setEditando(null);
    setParaInicial("");
    setConfirmandoCancelar(false);
    limparFormulario();
  };

  /* Silêncio aqui seria o pior desfecho: a pessoa sai achando que convidou
     alguém que nunca vai ser avisado. */
  const avisarConvidadosDeFora = (ignorados: number[]) => {
    if (ignorados.length === 0) return;
    const nomes = ignorados
      .map((id) => users.find((u) => u.id === String(id))?.name)
      .filter(Boolean)
      .map((n) => nomeCurto(n as string));
    toast.warning("Alguns convidados ficaram de fora", {
      description: `${nomes.join(", ") || "Sem cadastro no Agendador"} — avise por outro caminho.`,
    });
  };

  /**
   * Outra tela mexeu na reserva enquanto esta alterava (409
   * `alterada_por_outro`). A alteração recomeça da reserva como ela está AGORA,
   * e não do formulário: reenviar o que a tela tinha desfaria, em silêncio, o
   * que a outra tela acabou de gravar. Se ela sumiu deste dia ou deixou de ser
   * da pessoa, a alteração acaba.
   */
  const recomecarComoEsta = async (antiga: ReservaDeSala) => {
    try {
      const r = await listarAgendaDeSalas({ data: { data: antiga.data } });
      if (dia === antiga.data) setReservas(r.reservas);
      const atual = r.reservas.find((x) => x.id === antiga.id);
      if (atual && podeAlterarReserva(atual)) {
        comecarAlteracao(atual); // volta ao dia dela, e trocar o dia relê a grade
        return;
      }
      sairDaAlteracao();
      if (dia !== antiga.data) await recarregarAgenda();
    } catch {
      sairDaAlteracao();
      await recarregarAgenda();
    }
  };

  /** Erro de criar, alterar ou cancelar: o que a pessoa lê e o que a tela relê. */
  const tratarFalha = async (e: unknown, titulo: string) => {
    const f = lerFalha(e);
    toast.error(titulo, { description: mensagemDaFalha(e) });
    if (f.motivo === "alterada_por_outro" && editando) {
      await recomecarComoEsta(editando);
      return;
    }
    /* Alterando, estes três dizem que a reserva não é mais o que a tela pensa —
       sumiu, acabou ou não é da pessoa. Insistir não resolve: sai da alteração
       e relê, que traz o `pode_editar` de agora. */
    const reservaMudou =
      f.motivo === "nao_encontrada" || f.motivo === "encerrada" || f.motivo === "sem_permissao";
    if (editando && reservaMudou) sairDaAlteracao();
    /* Conflito quer dizer que a agenda desta tela está velha: alguém pegou a
       sala enquanto o formulário estava aberto. Reler é o que faz o bloco novo
       aparecer na grade, em vez de deixar a pessoa tentando de novo no mesmo
       horário. */
    if (f.motivo === "conflito" || reservaMudou) await recarregarAgenda();
  };

  const salvarAlteracao = async (r: ReservaDeSala) => {
    if (!mudanca) return;
    setEnviando("gravar");
    try {
      const res = await editarReservaDeSala({ data: { id: r.id, ...mudanca } });
      /* A confirmação sai do que a tela mandou, e não da resposta: a reserva
         já foi gravada, e uma resposta sem o objeto `reserva` não pode virar
         "Não foi possível alterar". */
      const nomeDaSala = salas.find((s) => s.id === salaId)?.nome ?? r.sala;
      toast.success("Reserva alterada", {
        description: `${nomeDaSala} · ${diaPorExtenso(dia)} · ${inicio} às ${fim}`,
      });
      avisarMudanca(dia);
      if (dia !== r.data) avisarMudanca(r.data);
      avisarConvidadosDeFora(res.participantesIgnorados);
      sairDaAlteracao();
      await recarregarAgenda();
    } catch (e) {
      await tratarFalha(e, "Não foi possível alterar");
    } finally {
      setEnviando(null);
    }
  };

  const cancelar = async () => {
    if (!editando || enviando) return;
    const r = editando;
    setEnviando("cancelar");
    try {
      await cancelarReservaDeSala({ data: { id: r.id } });
      toast.success("Reserva cancelada", {
        description: `${r.sala} · ${diaPorExtenso(r.data)} · ${r.inicio} às ${r.fim}`,
      });
      avisarMudanca(r.data);
      sairDaAlteracao();
      await recarregarAgenda();
    } catch (e) {
      await tratarFalha(e, "Não foi possível cancelar");
    } finally {
      setEnviando(null);
    }
  };

  const enviar = async () => {
    if (impedimento || salaId === null || enviando) return;
    if (editando) {
      await salvarAlteracao(editando);
      return;
    }
    setEnviando("gravar");
    try {
      const alvo = paraQuem ? outros.find((u) => u.id === paraQuem) : undefined;
      /* Os DOIS campos de "para quem": o Agendador prefere o id (e daí tira o
         telefone, que é como o WhatsApp de confirmação chega), mas cai no nome
         quando a pessoa ainda não tem cadastro lá — mandando só o id, ela
         sumiria da reserva em silêncio. */
      const idDoAlvo = alvo ? Number(alvo.id) : Number.NaN;
      const r = await reservarSalaDeReuniao({
        data: {
          data: dia,
          inicio,
          fim,
          salaId,
          motivo: motivo.trim(),
          participantesIam: participantes.map(Number).filter((n) => Number.isInteger(n) && n > 0),
          paraIamId: Number.isInteger(idDoAlvo) ? idDoAlvo : null,
          paraNome: alvo?.name ?? "",
        },
      });

      toast.success(`${r.reserva.sala} reservada`, {
        description: `${diaPorExtenso(dia)} · ${inicio} às ${fim}`,
      });
      avisarMudanca(dia);
      avisarConvidadosDeFora(r.participantesIgnorados);

      /* O horário sai junto com o resto, e não é detalhe: mantido, ele vira um
         choque com a reserva que ACABOU de ser criada, e o painel passa a
         avisar a pessoa contra ela mesma — "esse horário bate com Revisão do
         orçamento". */
      limparFormulario();
      await recarregarAgenda();
    } catch (e) {
      await tratarFalha(e, "Não foi possível reservar");
    } finally {
      setEnviando(null);
    }
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label={editando ? "Alterar reserva de sala" : "Reservar sala de reunião"}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-180 flex items-start justify-center overflow-y-auto px-3 pb-8"
      /* O respiro do topo sai da própria `--titlebar-h`: a barra de título do
         app é `fixed` com z acima deste modal, e sem isso o cartão desliza por
         baixo dela. */
      style={{ paddingTop: "calc(var(--titlebar-h) + 1.5rem)" }}
    >
      <TravaScroll />
      <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={aoFechar} />

      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        transition={{ type: "spring", stiffness: 420, damping: 34, mass: 0.7 }}
        className="relative z-10 w-full max-w-375 overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
      >
        {/* Cabeçalho: o que é, que dia, e o botão de sair */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-secondary/50 px-4 py-2.5">
          {editando ? (
            <Pencil className="h-4 w-4 shrink-0 text-primary" />
          ) : (
            <DoorOpen className="h-4 w-4 shrink-0 text-primary" />
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold">
              {editando ? "Alterar reserva de sala" : "Reservar sala de reunião"}
            </div>
            {/* `first-letter:uppercase`, e não `capitalize`: em português só a
                primeira letra sobe. O `capitalize` escrevia "Sexta-Feira, 18 De
                Setembro De 2026". */}
            <div className="truncate text-[11px] text-muted-foreground first-letter:uppercase">
              {diaPorExtenso(dia)}
            </div>
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            {carregandoAgenda && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
            )}
            <button
              onClick={() => andarDias(-1)}
              aria-label="Dia anterior"
              className="rounded-md border border-border p-1.5 transition hover:bg-secondary"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <label className="relative">
              <CalendarDays className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="date"
                value={dia}
                onChange={(e) => e.target.value && setDia(e.target.value)}
                className="input rounded-md border border-border bg-background py-1 pl-7 pr-1.5 text-xs outline-none"
              />
            </label>
            <button
              onClick={() => setDia(dataParaIso(new Date()))}
              className="rounded-md border border-border px-2 py-1 text-[11px] font-medium transition hover:bg-secondary"
            >
              Hoje
            </button>
            <button
              onClick={() => andarDias(1)}
              aria-label="Próximo dia"
              className="rounded-md border border-border p-1.5 transition hover:bg-secondary"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={aoFechar}
              aria-label="Fechar"
              className="ml-1 rounded-md p-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {falhaGeral && (
          <div className="border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
            {falhaGeral}
          </div>
        )}

        <div className="flex flex-col lg:flex-row">
          {/* Agenda do dia */}
          <div className="min-w-0 flex-1 border-border lg:border-r">
            {carregandoSalas ? (
              <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Carregando as salas…
              </div>
            ) : salas.length === 0 ? (
              <div className="py-24 text-center text-sm text-muted-foreground">
                Nenhuma sala disponível no Agendador.
              </div>
            ) : (
              /* `items-start` é o que mantém a grade certa, não é estilo.
                 Sem ele, o `align-items: stretch` do flex limitava as colunas à
                 altura VISÍVEL do contêiner, e dentro delas a grade — que é um
                 item flex, e portanto encolhe — passava de 28px para 23,5px por
                 faixa de 30 min. A régua das horas é bloco e não encolhe junto:
                 daí os horários sobrando embaixo, sem coluna ao lado. E o
                 estrago maior era invisível: os blocos de reserva são
                 posicionados por conta com ALTURA_PASSO, então iam se afastando
                 do horário real quase 100px ao fim do dia.

                 A grade ainda rola, para o caso de uma reserva fora do
                 expediente esticar a janela além do que cabe no cartão. */
              <div className="flex max-h-[min(74vh,760px)] items-start overflow-auto p-4">
                {/* Régua das horas */}
                <div className="sticky left-0 z-10 w-12 shrink-0 bg-card pt-7">
                  {marcas.map((m) => (
                    <div
                      key={m}
                      style={{ height: ALTURA_PASSO }}
                      className="relative text-right text-[10px] tabular-nums text-muted-foreground"
                    >
                      {m % 60 === 0 && (
                        <span className="absolute -top-1.5 right-2">{emHora(m)}</span>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex min-w-0 flex-1 gap-3">
                  {salas.map((sala) => (
                    <ColunaDaSala
                      key={sala.id}
                      sala={sala}
                      marcas={marcas}
                      janela={janela}
                      reservas={outrasReservas.filter((r) => r.sala_id === sala.id)}
                      selecionada={salaId === sala.id && escolhaCompleta}
                      inicio={inicio}
                      fim={fim}
                      ocupado={ocupado}
                      aoClicar={(minuto) => clicarSlot(sala.id, minuto)}
                      aoAlterar={enviando ? undefined : comecarAlteracao}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Formulário */}
          <aside className="w-full shrink-0 space-y-3 p-4 lg:w-[340px]">
            {/* Alterando: qual reserva, como ela está no Agendador, e a saída
                para voltar a reservar outro horário. */}
            {editando && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                  <Pencil className="h-3 w-3" /> Alterando a reserva
                </div>
                <div className="mt-1 truncate text-sm font-medium">
                  {editando.motivo || "Reunião"}
                </div>
                {deOutraPessoa && (
                  <div className="truncate text-[11px] text-muted-foreground">
                    Reservada por{" "}
                    <span className="font-medium text-foreground">
                      {nomeCurto(editando.responsavel || "—")}
                    </span>
                  </div>
                )}
                <div className="truncate text-[11px] text-muted-foreground">
                  Como está: {editando.sala} · {diaCurto(editando.data)} · {editando.inicio}–
                  {editando.fim}
                </div>
                {jaComecou && (
                  <div className="mt-1 text-[11px] text-muted-foreground">
                    Em andamento: dá para mudar o término, a sala e os dados — o início, não.
                  </div>
                )}
                <button
                  type="button"
                  onClick={sairDaAlteracao}
                  disabled={!!enviando}
                  className="mt-1.5 text-[11px] font-medium text-primary hover:underline disabled:opacity-50"
                >
                  Fazer uma reserva nova em vez disso
                </button>
              </div>
            )}

            <div>
              <Rotulo>Sala</Rotulo>
              <select
                value={salaId ?? ""}
                onChange={(e) => setSalaId(Number(e.target.value) || null)}
                disabled={salas.length === 0}
                className="input mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none"
              >
                {salas.length === 0 && <option value="">—</option>}
                {salas.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.nome}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Rotulo>Início</Rotulo>
                <input
                  type="time"
                  step={60 * PASSO}
                  value={inicio}
                  onChange={(e) => setInicio(e.target.value)}
                  disabled={jaComecou}
                  title={jaComecou ? "A reunião já começou: o início não muda." : undefined}
                  className="input mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none disabled:cursor-not-allowed disabled:opacity-60"
                />
              </div>
              <div>
                <Rotulo>Término</Rotulo>
                <input
                  type="time"
                  step={60 * PASSO}
                  value={fim}
                  onChange={(e) => setFim(e.target.value)}
                  className="input mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none"
                />
              </div>
            </div>

            <div>
              <Rotulo>Motivo</Rotulo>
              <input
                value={motivo}
                onChange={(e) => setMotivo(e.target.value.slice(0, 255))}
                placeholder="Ex: alinhamento do projeto SGL"
                className="input mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none"
              />
            </div>

            <div>
              <Rotulo>Para quem</Rotulo>
              <select
                value={paraQuem}
                onChange={(e) => setParaQuem(e.target.value)}
                className="input mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm outline-none"
              >
                <option value="">
                  {deOutraPessoa
                    ? `Para quem reservou (${nomeCurto(editando.responsavel || "—")})`
                    : "Para mim"}
                </option>
                {outros.map((u) => (
                  <option key={u.id} value={u.id}>
                    {nomeCurto(u.name)} · {u.jobTitle}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Rotulo>
                  <Users className="mr-1 inline h-3 w-3" />
                  Participantes
                </Rotulo>
                {participantes.length > 0 && (
                  <button
                    onClick={() => setParticipantes([])}
                    className="text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    limpar ({participantes.length})
                  </button>
                )}
              </div>
              <div className="relative mt-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={buscaPessoa}
                  onChange={(e) => setBuscaPessoa(e.target.value)}
                  placeholder="Procurar pessoa"
                  className="input w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-2 text-xs outline-none"
                />
              </div>
              <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto">
                {convidaveis.map((u) => {
                  const marcado = participantes.includes(u.id);
                  return (
                    <li key={u.id}>
                      <button
                        onClick={() => alternarParticipante(u.id)}
                        className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition ${
                          marcado ? "bg-primary/10 text-foreground" : "hover:bg-secondary"
                        }`}
                      >
                        <UserAvatar
                          nome={u.name}
                          iniciais={u.avatar || u.name.slice(0, 1)}
                          className="h-6 w-6 text-[9px]"
                        />
                        <span className="min-w-0 flex-1 truncate">{nomeCurto(u.name)}</span>
                        <span
                          className={`h-3.5 w-3.5 shrink-0 rounded-[4px] border-2 transition-[background-color,border-color] ${
                            marcado ? "border-primary bg-primary" : "border-border"
                          }`}
                        />
                      </button>
                    </li>
                  );
                })}
                {convidaveis.length === 0 && (
                  <li className="px-1.5 py-3 text-center text-[11px] text-muted-foreground">
                    Ninguém com esse nome.
                  </li>
                )}
              </ul>
            </div>

            {impedimento && (
              <p className="rounded-md bg-secondary px-2.5 py-2 text-[11px] text-muted-foreground">
                {impedimento}
              </p>
            )}

            <button
              onClick={() => void enviar()}
              disabled={!!impedimento || !!enviando}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-primary py-2 text-sm font-semibold text-primary-foreground shadow-sm transition-[filter,opacity] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {enviando === "gravar" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : editando ? (
                <Pencil className="h-4 w-4" />
              ) : (
                <DoorOpen className="h-4 w-4" />
              )}
              {editando
                ? enviando === "gravar"
                  ? "Salvando…"
                  : "Salvar alterações"
                : enviando === "gravar"
                  ? "Reservando…"
                  : "Reservar"}
            </button>

            {/* Cancelar pede confirmação na própria tela: é a única ação daqui
                que não se desfaz — a sala volta a ficar livre e outra pessoa
                pode pegá-la no minuto seguinte. */}
            {editando &&
              (confirmandoCancelar ? (
                <div className="rounded-md border border-destructive/40 bg-destructive/5 p-2.5">
                  <p className="text-[11px] text-foreground">
                    Cancelar <strong>{editando.motivo || "a reunião"}</strong> na {editando.sala},{" "}
                    {diaCurto(editando.data)}, das {editando.inicio} às {editando.fim}? A sala fica
                    livre para outras pessoas.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => void cancelar()}
                      disabled={!!enviando}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-destructive py-1.5 text-xs font-semibold text-destructive-foreground transition hover:brightness-110 disabled:opacity-50"
                    >
                      {enviando === "cancelar" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      {enviando === "cancelar" ? "Cancelando…" : "Sim, cancelar"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmandoCancelar(false)}
                      disabled={!!enviando}
                      className="flex-1 rounded-md border border-border py-1.5 text-xs font-medium transition hover:bg-secondary disabled:opacity-50"
                    >
                      Voltar
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmandoCancelar(true)}
                  disabled={!!enviando}
                  className="flex w-full items-center justify-center gap-2 rounded-md border border-destructive/40 py-1.5 text-xs font-semibold text-destructive transition hover:bg-destructive/10 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Cancelar a reserva
                </button>
              ))}
          </aside>
        </div>
      </motion.div>
    </motion.div>
  );
}

/* ------------------------------ Peças da tela ------------------------------ */

function Rotulo({ children }: { children: ReactNode }) {
  return (
    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </span>
  );
}

function diaPorExtenso(iso: string) {
  const d = isoParaData(iso);
  if (!d) return iso;
  return d.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

/** "qui., 10/12" — para caber numa linha do formulário. */
function diaCurto(iso: string) {
  const d = isoParaData(iso);
  if (!d) return iso;
  return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
}

interface Formulario {
  salaId: number;
  inicio: string;
  fim: string;
  motivo: string;
  /** Id do colega no CONECTA; "" é "para quem reservou" ("Para mim", na própria). */
  paraQuem: string;
  participantes: string[];
}

/**
 * Quem reservou, entre as pessoas do CONECTA. Reserva nova (`null`) é de quem
 * está aqui. A de outra pessoa sai pelo `responsavel`, que é nome: como na
 * agenda do dia, vale porque os dois sistemas leem o cadastro da mesma IAM.
 * `undefined` quando o nome não bate com ninguém da lista.
 */
function donoDaReserva(r: ReservaDeSala | null, users: User[], eu: User): User | undefined {
  if (!r) return eu;
  const alvo = nomeComparavel(r.responsavel ?? "");
  if (!alvo) return undefined;
  if (nomeComparavel(eu.name) === alvo) return eu;
  return users.find((u) => nomeComparavel(u.name) === alvo);
}

/**
 * Quem dá para escolher em "Para quem" e nos convidados: todo mundo menos o
 * dono da reserva. Na própria, sai quem está aqui, como sempre foi. Na de
 * outra pessoa — quem gerencia todas as salas abre qualquer uma (09/12/2026) —
 * sai o dono e quem está aqui entra, porque pode ser o "para quem" dela.
 */
function semODono(r: ReservaDeSala | null, users: User[], eu: User): User[] {
  const dono = donoDaReserva(r, users, eu);
  return users.filter((u) => u.id !== dono?.id);
}

/**
 * A reserva do Agendador como o formulário a mostra.
 *
 * O "Para quem" vem pelo id da IAM; sem ele, pelo nome — os dois sistemas
 * leem o cadastro da mesma IAM, então o nome é o mesmo dos dois lados. Quem
 * não está na lista do CONECTA (ou é o próprio dono) vira "para quem reservou"
 * na tela, mas isso não vai ao Agendador: o "Para quem" só é mandado se mexido.
 */
function formularioDaReserva(r: ReservaDeSala, outros: User[]): Formulario {
  let paraQuem = "";
  if (r.para_iam_id) {
    const id = String(r.para_iam_id);
    if (outros.some((u) => u.id === id)) paraQuem = id;
  } else if (r.para_nome) {
    const alvo = nomeComparavel(r.para_nome);
    paraQuem = outros.find((u) => nomeComparavel(u.name) === alvo)?.id ?? "";
  }
  return {
    salaId: r.sala_id,
    inicio: r.inicio,
    fim: r.fim,
    motivo: r.motivo ?? "",
    paraQuem,
    participantes: (r.participantes_iam ?? []).map(String),
  };
}

/**
 * Uma coluna da grade: os slots livres no fundo, as reservas por cima.
 *
 * Os dois em camadas, e não numa lista só, porque uma reserva pode começar e
 * terminar fora do passo de 30 min (o Agendador aceita 14:10, por exemplo) —
 * posicionada de forma absoluta, ela cobre exatamente o que ocupa, enquanto os
 * botões de fundo continuam sendo uma grade regular e clicável.
 */
function ColunaDaSala({
  sala,
  marcas,
  janela,
  reservas,
  selecionada,
  inicio,
  fim,
  ocupado,
  aoClicar,
  aoAlterar,
}: {
  sala: SalaDeReuniao;
  marcas: number[];
  janela: { de: number; ate: number };
  reservas: ReservaDeSala[];
  selecionada: boolean;
  inicio: string;
  fim: string;
  ocupado: (sid: number, de: number, ate: number) => boolean;
  aoClicar: (minuto: number) => void;
  /** Clique numa reserva que a pessoa pode alterar; `undefined` enquanto grava. */
  aoAlterar?: (r: ReservaDeSala) => void;
}) {
  const topo = (min: number) => ((min - janela.de) / PASSO) * ALTURA_PASSO;

  return (
    <div className="flex min-w-[170px] flex-1 flex-col">
      <div className="mb-1 flex h-6 items-center gap-1.5 text-xs font-semibold">
        <DoorOpen className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="truncate">{sala.nome}</span>
      </div>

      {/* `shrink-0`: esta caixa é item de um flex em coluna, e item de flex
          encolhe por padrão. Foi assim que as faixas de 30 min viraram 23,5px e
          a grade saiu do lugar dos horários — o `items-start` lá em cima já
          resolve a causa, e isto impede que volte por outro caminho. */}
      <div className="relative shrink-0 overflow-hidden rounded-lg border border-border bg-background">
        {marcas.map((m) => {
          const livre = !ocupado(sala.id, m, m + PASSO);
          return (
            <button
              key={m}
              type="button"
              disabled={!livre}
              onClick={() => aoClicar(m)}
              style={{ height: ALTURA_PASSO }}
              title={livre ? `Reservar a partir de ${emHora(m)}` : undefined}
              className={`block w-full border-b transition-colors last:border-b-0 ${
                m % 60 === 0 ? "border-border" : "border-border/40"
              } ${livre ? "hover:bg-primary/10" : "cursor-not-allowed"}`}
            />
          );
        })}

        {reservas.map((r) => {
          const de = Math.max(emMinutos(r.inicio), janela.de);
          const ate = Math.min(emMinutos(r.fim), janela.ate);
          const estilo = {
            top: topo(de),
            height: Math.max(ALTURA_PASSO / 2, topo(ate) - topo(de)),
          };
          const dica = `${r.inicio}–${r.fim} · ${r.motivo} · ${r.responsavel}`;
          const conteudo = (
            <>
              <div className="truncate font-semibold text-foreground">{r.motivo}</div>
              <div className="truncate text-muted-foreground">
                {r.inicio}–{r.fim} · {nomeCurto(r.para_nome || r.responsavel)}
              </div>
            </>
          );
          /* A reserva que dá para alterar vira botão — é por ela que se altera
             sem sair do modal. É a da pessoa, ou qualquer uma para quem
             gerencia todas as salas. As outras continuam só informando. */
          if (aoAlterar && podeAlterarReserva(r)) {
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => aoAlterar(r)}
                style={estilo}
                title={`${dica} · clique para alterar ou cancelar`}
                className="absolute inset-x-1 overflow-hidden rounded-md border border-primary/60 bg-primary/20 px-1.5 py-0.5 text-left text-[10px] leading-tight transition-colors hover:bg-primary/30"
              >
                {conteudo}
              </button>
            );
          }
          return (
            <div
              key={r.id}
              style={estilo}
              title={dica}
              className="absolute inset-x-1 overflow-hidden rounded-md border border-primary/40 bg-primary/15 px-1.5 py-0.5 text-[10px] leading-tight"
            >
              {conteudo}
            </div>
          );
        })}

        {selecionada && (
          <div
            style={{
              top: topo(emMinutos(inicio)),
              height: Math.max(ALTURA_PASSO, topo(emMinutos(fim)) - topo(emMinutos(inicio))),
            }}
            className="pointer-events-none absolute inset-x-1 flex items-center justify-center rounded-md border-2 border-dashed border-primary bg-primary/20 text-[10px] font-bold text-primary"
          >
            {inicio}–{fim}
          </div>
        )}
      </div>
    </div>
  );
}

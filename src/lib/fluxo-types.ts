export type Role = "gerente" | "supervisor" | "adm";
/** "quinzenal" é a cada 15 dias, contados do prazo. */
/** "alternado" é dia sim, dia não: a cada 2 dias corridos, contados do prazo. */
export type Frequency = "diaria" | "alternado" | "semanal" | "quinzenal" | "mensal" | "anual";
export type Status = "pendente" | "andamento" | "concluida";
export type Priority = "alta" | "media" | "baixa";

export interface User {
  id: string;
  name: string;
  role: Role;
  jobTitle: string;
  sector: string;
  avatar: string;
  supervisorId?: string; // for adm users, who supervises them
  /** O nome do chefe no organograma. Existe mesmo quando o chefe nunca
   *  entrou no Fluxo — aí não há `supervisorId` para apontar. */
  supervisorNome?: string;
  score: number;
  streak: number;
  email?: string;
  phone?: string;
  contactCompleted?: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  type: string;
  dataUrl: string;
  at: string;
  userId: string;
}

export interface Comment {
  id: string;
  userId: string;
  text: string;
  at: string;
  attachments?: Attachment[];
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  /**
   * Só nesta ocorrência (22/10/2026): numa recorrente, o item não vai para a
   * próxima. Os itens fixos (sem isto) são copiados a cada ocorrência.
   */
  soDestaVez?: boolean;
}

export type ActivityKind =
  | "criada"
  | "status"
  | "atribuicao"
  | "comentario"
  | "checklist"
  | "editada"
  | "concluida"
  | "mencao";

export interface ActivityEntry {
  id: string;
  at: string;
  userId: string;
  kind: ActivityKind;
  text: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  sector: string;
  createdBy: string;
  assigneeId: string;
  mentions: string[]; // user ids mentioned
  frequency: Frequency;
  status: Status;
  score: number;
  /**
   * ISO. `null` = tarefa sem prazo: nunca fica atrasada, vai para o fim das
   * listas e conta neutra no placar. Recorrência exige prazo — é dele que sai a
   * próxima data.
   */
  dueDate: string | null;
  /**
   * Horário escolhido para o prazo, "HH:mm". Com ele o prazo vence nessa hora
   * (o servidor acerta a hora de `dueDate` para bater); sem ele o prazo segue a
   * regra de sempre, fim da tarde ou fim do dia, e a hora não é mostrada.
   */
  dueTime?: string | null;
  /**
   * ISO. O dia em que a tarefa começa, no Gantt (17/11/2026). `null` ou ausente =
   * não definido: a barra começa em `createdAt`. Só o Gantt o muda; os outros
   * caminhos o mandam de volta como está. Ausente na gravação = o servidor não mexe.
   */
  startDate?: string | null;
  recurring: boolean;
  recurringUntil?: string | null;
  /**
   * Dias da semana em que repete, quando `frequency` é "semanal".
   * 0 = domingo … 6 = sábado. Vazio ou ausente = repete no mesmo dia da semana
   * do prazo atual, que é o comportamento de quem não escolheu nada.
   */
  recurringWeekdays?: number[] | null;
  /**
   * Dia do mês em que repete, quando `frequency` é "mensal" ou "anual".
   * 1 a 31, -1 para "último dia do mês" ou -2 para "último dia útil do mês".
   * Ausente = mantém o dia do prazo. No anual, o mês é o do prazo.
   * Meses curtos são tratados por `proximaOcorrencia`: dia 31 em fevereiro cai
   * no dia 28/29, em vez de escorregar para março.
   */
  recurringMonthDay?: number | null;
  /**
   * Recorrente: mostrar, nesta e nas próximas ocorrências, os anexos, os comentários e a Timeline
   * das anteriores (22/12/2026). O conteúdo é LIDO delas (`carregarHistoricoDaSerie`) e nunca
   * entra em `attachments` nem em `comments`: ali contaria como comprovante desta.
   * Ausente na gravação = o servidor não mexe.
   */
  keepHistory?: boolean;
  priority: Priority;
  tags: string[];
  createdAt: string;
  order: number; // for kanban ordering
  comments: Comment[];
  checklist: ChecklistItem[];
  activity: ActivityEntry[];
  attachments?: Attachment[];
  /**
   * Se os satélites (checklist, comentários, histórico, anexos) desta tarefa já
   * vieram do banco.
   *
   * A listagem do login traz só etiquetas, menções e dias de recorrência (ver
   * `COLUNAS_TAREFA`); o resto seria uma consulta por tabela e por tarefa para
   * desenhar um quadro. Chega quando a tarefa é aberta. Até lá, essas listas
   * estão vazias por ignorância, não porque a tarefa não tenha nada.
   *
   * Sem esta marca as duas situações eram indistinguíveis, e `gravarTarefa`
   * mandava as listas vazias como se fossem verdade — apagando no banco o que
   * ela apenas não tinha carregado. Nasce `true` em tarefa criada aqui (que já
   * nasce completa) e vira `true` quando `carregarSatelites` responde.
   */
  satellitesLoaded?: boolean;
  /**
   * Marks the task as part of "Meu pack" — the user's daily non-negotiables.
   * Only meaningful for the task's assignee.
   */
  inPack?: boolean;
  /**
   * Se true, exige pelo menos um anexo (comprovante) antes de marcar como concluída.
   * Ex: conciliação bancária, pagamento, envio de relatório.
   */
  requireProof?: boolean;
  /**
   * Exige comprovante e o banco já tem anexo para ele, na tarefa ou num
   * comentário. Vem da listagem e só vale enquanto os anexos não foram
   * carregados (`satellitesLoaded`); depois disso, a lista em memória manda.
   */
  hasProof?: boolean;
  /**
   * Quantos itens o checklist tem e quantos estão marcados, vindo da listagem.
   * Vale enquanto o checklist não foi carregado — ver `progressoDoChecklist`.
   */
  checklistResumo?: { total: number; feitos: number };
  /** Reações de quem enxerga a tarefa, uma por pessoa — ver `reacoes.functions.ts`. */
  reactions?: { userId: string; emoji: string }[];
  /**
   * Tempo estimado (em minutos) para executar essa tarefa. Opcional.
   */
  estimatedMinutes?: number;
  /**
   * Se preenchido, a tarefa é uma subtarefa de um Projeto.
   * A subtarefa continua sendo a tarefa do dia-a-dia do assignee.
   */
  projectId?: string;
  /**
   * Quando foi marcada como concluída (ISO) — o clique. Vem de `concluida_em`,
   * que o servidor deriva da situação; aqui é preenchido na hora, de forma
   * otimista, e a sincronização traz o valor do banco. Nulo fora de "concluida".
   */
  completedAt?: string | null;
  /**
   * O dia em que a tarefa de fato terminou ("yyyy-MM-dd"), quando a pessoa
   * informou — para quem esqueceu de marcar no dia. A Timeline mostra esta
   * data; pontos e prazo seguem o clique (`completedAt`).
   */
  actualCompletionDate?: string | null;
  /**
   * Só na próxima ocorrência de uma recorrente, enquanto ela é gravada: quando
   * ela passa a existir na tela (ISO, "amanhã à meia-noite"). Ver `salvarTarefa`.
   */
  availableFrom?: string | null;
  /**
   * Também só na próxima ocorrência: a ocorrência que a gerou. O servidor copia
   * dela o que mora fora da tarefa (dias da semana, etiquetas, menções,
   * checklist), que esta tela só conhece se a tarefa tiver sido aberta.
   */
  previousOccurrenceId?: string;
}

export type ProjectStatus = "ativo" | "pausado" | "concluido";

export interface Project {
  id: string;
  name: string;
  description?: string;
  status: ProjectStatus;
  ownerId: string;      // criador / responsável do projeto
  memberIds: string[];  // pessoas participando do projeto
  sector?: string;
  dueDate?: string;     // ISO
  createdAt: string;
  createdBy: string;
  color?: string;       // ex.: oklch(...) ou #rrggbb (cor personalizada)
  /**
   * A "cara" do projeto: a foto que aparece no cabeçalho e nos cartões das
   * subtarefas. `/api/anexo/<id>` depois de gravada; um `data:` só enquanto sobe.
   */
  photoUrl?: string;
  /**
   * Fotos e arquivos de acompanhamento do projeto — telas, comprovantes,
   * evidências. Visíveis a todos que enxergam o projeto.
   */
  attachments?: Attachment[];
}

export type PackTemplateScope = "cargo" | "pessoa";

export interface PackTemplateItem {
  id: string;
  title: string;
  estimatedMinutes?: number;
}

export interface PackTemplate {
  id: string;
  name: string;                 // ex.: "Supervisor de Operações"
  scope: PackTemplateScope;     // cargo (jobTitle) ou pessoa (userId)
  targetJobTitle?: string;      // usado quando scope="cargo"
  targetUserId?: string;        // usado quando scope="pessoa"
  items: PackTemplateItem[];
  description?: string;
  createdBy: string;
  createdAt: string;
}

export interface MinuteTopic {
  id: string;
  text: string;
  kind: "decisao" | "proximo" | "atencao";
  taskId?: string; // if converted to task
}

export interface MeetingMinute {
  id: string;
  roomName: string;
  roomLabel: string;
  createdAt: string; // ISO
  createdBy: string; // userId who generated
  participantIds: string[]; // user ids (best-effort match)
  participantNames: string[];
  markdown: string;
  topics: MinuteTopic[];
}

export interface Notification {
  id: string;
  userId: string; // recipient
  /* "comunicado" e "mural" (14/10/2026): comunicado oficial do Mural e
     marcação com @ num post. Os dois levam ao /mural. */
  type:
    | "mencao"
    | "atribuida"
    | "prazo"
    | "concluida"
    | "chamada_perdida"
    | "projeto"
    | "lembrete"
    | "comunicado"
    | "mural"
    /* Agenda travada (14/10/2026): travou, mudou, cancelou e o "começa em
       X min" (ver `ehAlertaDeCompromisso`). Leva ao /calendario. */
    | "compromisso";
  title: string;
  desc: string;
  at: string; // ISO
  read?: boolean;
  taskId?: string;
  roomName?: string;
  roomLabel?: string;
  fromUserId?: string;
  /** "te adicionou a um projeto": o projeto que o clique abre. */
  projectId?: string;
  /** Aviso da agenda travada: o compromisso que o clique abre no calendário. */
  compromissoId?: string;
  /** Aviso do Mural (27/11/2026): o post, e o comentário, que o clique abre. */
  muralPostId?: string;
  muralComentarioId?: string;
}

export interface Meta {
  id: string;
  scope: "user" | "sector";
  scopeId: string;
  // Os períodos de meta são outra lista (ver `metas.functions.ts`); a
  // frequência quinzenal da tarefa não vale aqui.
  period: Exclude<Frequency, "quinzenal" | "alternado">;
  metric: "tarefas" | "pontos";
  target: number;
}

export interface CompletionEntry {
  id: string;
  taskId: string;
  userId: string;
  points: number;
  priority: Priority;
  onTime: boolean;
  at: string;
}

/**
 * Setores reais da empresa, como aparecem em `COLABORADORES.SETOR`.
 * Os ids são os slugs produzidos por `setorParaId()` — mudar um exige mudar o outro.
 */
export const sectors = [
  { id: "campo", name: "Campo", color: "oklch(0.792 0.181 146)" },
  { id: "gestao", name: "Gestão", color: "oklch(0.746 0.148 233)" },
  { id: "rh", name: "Recursos Humanos", color: "oklch(0.70 0.19 288)" },
  { id: "pcp", name: "PCP", color: "oklch(0.72 0.20 330)" },
  { id: "administrativo", name: "Administrativo", color: "oklch(0.828 0.171 84)" },
  { id: "financeiro", name: "Financeiro", color: "oklch(0.80 0.16 60)" },
  { id: "qualidade", name: "Qualidade", color: "oklch(0.75 0.15 190)" },
  { id: "seguranca", name: "Segurança", color: "oklch(0.70 0.20 25)" },
  { id: "apoio", name: "Apoio", color: "oklch(0.74 0.12 165)" },
  { id: "compras", name: "Compras", color: "oklch(0.76 0.16 105)" },
  { id: "ti", name: "TI", color: "oklch(0.70 0.17 265)" },
  { id: "manutencao", name: "Manutenção", color: "oklch(0.72 0.14 45)" },
  { id: "frotas", name: "Frotas", color: "oklch(0.68 0.13 210)" },
  { id: "controladoria", name: "Controladoria", color: "oklch(0.73 0.15 310)" },
  { id: "dho", name: "DHO", color: "oklch(0.76 0.14 350)" },
  { id: "facilities", name: "Facilities", color: "oklch(0.71 0.11 130)" },
  // 20/10/2026: setores novos no organograma.
  { id: "contabil", name: "Contábil", color: "oklch(0.74 0.13 75)" },
  { id: "qualidade-florestal", name: "Qualidade Florestal", color: "oklch(0.70 0.16 150)" },
  // 22/12/2026: já existia no organograma (e na sala Suprimentos), faltava aqui —
  // a tela mostrava o id cru "suprimentos", sem cor.
  { id: "suprimentos", name: "Suprimentos", color: "oklch(0.67 0.14 120)" },
  { id: "sem-setor", name: "Sem setor", color: "oklch(0.60 0.02 260)" },
];

export const roleLabels: Record<Role, string> = {
  gerente: "Gerente Geral",
  supervisor: "Supervisor",
  adm: "ADM (Colaborador)",
};

export const freqLabels: Record<Frequency, string> = {
  diaria: "Diária",
  alternado: "Dia sim, dia não",
  semanal: "Semanal",
  // Por extenso: "quinzenal" também se lê como "duas vezes por mês".
  quinzenal: "A cada 15 dias",
  mensal: "Mensal",
  anual: "Anual",
};

export const SEM_RECORRENCIA = "Sem recorrência";

/**
 * A frequência como a pessoa deve ler.
 *
 * `frequency` sozinha mentia. Toda tarefa nasce com "diaria" — a coluna do
 * banco não aceita vazio —, e quem decide se ela repete é `recurring`. Em
 * 24/09/2026, 282 das 284 tarefas ativas eram "Diária" sem repetir nada: a
 * tarefa pontual não tinha como se dizer pontual. Sem `recurring`, a
 * frequência é só o valor que preenche a coluna.
 */
export function rotuloDaFrequencia(t: Pick<Task, "frequency" | "recurring">): string {
  return t.recurring ? freqLabels[t.frequency] : SEM_RECORRENCIA;
}

/**
 * O progresso do checklist, para o "✓ 2/5" do cartão.
 *
 * Aberta, a tarefa tem a lista inteira em memória, e ela manda — inclusive o
 * item marcado agora e ainda não gravado. Fechada, só a listagem sabe: vale o
 * resumo que veio com ela. Sem isto, o cartão de uma tarefa que ninguém abriu
 * não mostrava progresso nenhum.
 */
export function progressoDoChecklist(t: Task): { feitos: number; total: number } {
  if (t.satellitesLoaded || !t.checklistResumo) {
    return { feitos: t.checklist.filter((c) => c.done).length, total: t.checklist.length };
  }
  return t.checklistResumo;
}

export const statusLabels: Record<Status, string> = {
  pendente: "A fazer",
  andamento: "Em andamento",
  concluida: "Concluída",
};

export const priorityLabels: Record<Priority, string> = {
  alta: "Alta",
  media: "Média",
  baixa: "Baixa",
};

export const priorityMultiplier: Record<Priority, number> = {
  alta: 1,
  media: 1,
  baixa: 1,
};

/* Valores claros o bastante para contrastar no tema escuro. */
export const priorityColor: Record<Priority, string> = {
  alta: "oklch(0.70 0.20 20)",
  media: "oklch(0.828 0.171 84)",
  baixa: "oklch(0.66 0.03 155)",
};

export const statusColor: Record<Status, string> = {
  pendente: "oklch(0.68 0.025 155)",
  andamento: "oklch(0.746 0.148 233)",
  concluida: "oklch(0.792 0.181 146)",
};
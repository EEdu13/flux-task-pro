export interface DepartmentRoom {
  name: string;
  label: string;
  desc: string;
  sector?: string;
}

/**
 * `name` é IDENTIFICADOR, não texto de tela: ele vira o nome da sala no LiveKit
 * e o pedaço da URL em `/salas/$roomName`. Só o `label` aparece para a pessoa.
 *
 * Daí duas regras que não são estilo:
 *
 * 1. Sem acento, sem barra, sem espaço. Um setor "CONTÁBIL/FISCAL" na URL
 *    viraria `/salas/contabil/fiscal` — outra rota, que não existe.
 *
 * 2. SEM HÍFEN. O hífen já tem dono: `rotuloDaSala`, abaixo, monta o rótulo com
 *    `roomName.split("-")`, tratando o que vem antes como o departamento e o
 *    que vem depois como o número da sala. Um `contabil-fiscal` seria lido como
 *    "departamento contabil, Sala fiscal".
 *
 * O `sector` casa com `perfis.setor`, que é o slug de `setorParaId()` — é com
 * ele que o "Ligar para" do Ctrl+K escolhe a sala da pessoa. Por isso o id sai
 * daquela função, e não de um nome inventado: "QUALIDADE" → `qualidade`,
 * "FROTAS" → `frotas`.
 *
 * 21/12/2026: a sala CONTÁBIL/FISCAL (`contabilfiscal`) saiu e deu lugar à
 * Qualidade; a Frotas entrou logo depois. O que ficou gravado com o nome
 * antigo (atas, reuniões) guarda o próprio título e não depende desta lista.
 *
 * 22/12/2026: a Qualidade virou Qualidade Florestal — é o setor de quem usa a
 * sala. Só o `label` e o `sector` mudaram; o `name` continua `qualidade`,
 * porque `qualidade-florestal` tem hífen (regra 2) e trocar o identificador
 * mudaria o endereço e a sala no LiveKit à toa. `name` e `sector` não precisam
 * ser iguais: o Ctrl+K casa pelo `sector`.
 */
export const DEPARTMENT_ROOMS: DepartmentRoom[] = [
  { name: "diretoria", label: "Diretoria", desc: "Sala da diretoria", sector: "diretoria" },
  { name: "financeiro", label: "Financeiro", desc: "Sala do time financeiro", sector: "financeiro" },
  { name: "controladoria", label: "Controladoria", desc: "Sala da controladoria", sector: "controladoria" },
  {
    name: "qualidade",
    label: "Qualidade Florestal",
    desc: "Sala do time de qualidade florestal",
    sector: "qualidade-florestal",
  },
  { name: "frotas", label: "Frotas", desc: "Sala do time de frotas", sector: "frotas" },
  { name: "ti", label: "TI", desc: "Sala de Tecnologia da Informação", sector: "ti" },
  { name: "rh", label: "RH", desc: "Sala de Recursos Humanos", sector: "rh" },
  { name: "dho", label: "DHO", desc: "Desenvolvimento Humano e Organizacional", sector: "dho" },
  { name: "pcp", label: "PCP", desc: "Planejamento e Controle da Produção", sector: "pcp" },
  { name: "suprimentos", label: "Suprimentos", desc: "Sala de suprimentos e compras", sector: "suprimentos" },
];

/**
 * A Diretoria e as salas numeradas dela ("diretoria-2"). Ela é sempre privada,
 * e desde 22/12/2026 só entram os gerentes e quem eles convidam — ver
 * `isRoomMember` (db.server) e `getRoomAccess`.
 */
export function isDiretoriaRoom(roomName: string): boolean {
  return roomName === "diretoria" || roomName.startsWith("diretoria-");
}

/**
 * "financeiro-2" → "Financeiro · Sala 2"; "financeiro" → "Financeiro · Sala 1".
 *
 * Usado pela sala do time e pela do convidado por link — o visitante via o
 * código cru da sala na tela.
 */
export function rotuloDaSala(roomName: string): string {
  const parts = roomName.split("-");
  const sector = parts[0] ?? roomName;
  const base = DEPARTMENT_ROOMS.find((r) => r.name === sector)?.label ?? sector;
  return parts.length === 1 ? `${base} · Sala 1` : `${base} · Sala ${parts[1]}`;
}

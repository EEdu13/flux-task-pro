/*
 * Chat: editar mensagem, grupos e anexos de grupo (08/12/2026).
 *
 * Pedido do usuário: criar grupo de chat (nome, foto opcional, membros), editar
 * a própria mensagem e anexar vários arquivos numa mensagem. Vários anexos não
 * pedem nada no banco: `gestor.anexos` já aceita mais de um por dono.
 *
 *   mensagens.editada_em        quando a mensagem foi editada. NULL = nunca
 *                               (todas as que já existem).
 *   chat_grupos                 o grupo. `historico_aberto`: quem entra depois
 *                               vê o que veio antes (escolha do admin). Apagar é
 *                               soft delete: `excluido_em`/`excluido_por`.
 *   chat_grupo_membros          quem está no grupo. Sair ou ser tirado também é
 *                               soft delete (`saiu_em`/`saiu_por`); quem volta
 *                               tem a linha reativada. `lida_ate`: até onde a
 *                               pessoa leu — o ✓✓ e as não lidas do grupo.
 *   chat_grupo_mensagens        as mensagens. `evento` marca as linhas que o
 *                               sistema escreve ("criou", "adicionou"...).
 *   chat_grupo_reacoes          uma reação por pessoa por mensagem, igual a
 *                               mensagem_reacoes.
 *   anexos.CK_anexos_dono_tipo  ganha 'grupo' (a foto) e 'msg_grupo' (anexo de
 *                               mensagem de grupo).
 *
 * Pedido explícito: nada do grupo se apaga de verdade. Por isso as chaves
 * estrangeiras para chat_grupos ficam SEM "ON DELETE CASCADE" — um DELETE feito
 * por fora esbarra nelas em vez de levar mensagens e membros junto. Só a reação
 * some com a mensagem (e mensagem de grupo não se apaga pelo app).
 *
 * Só ACRESCENTA, e só no schema gestor. A coluna nova nasce vazia e as tabelas
 * novas nascem vazias; o código que está no ar hoje não as lê. A troca da
 * restrição de anexos aceita tudo o que a antiga aceitava, e mais dois valores.
 *
 * Pode rodar mais de uma vez: cada passo confere se já foi feito.
 *
 * Para desfazer (com as tabelas novas ainda vazias):
 *   DROP TABLE gestor.chat_grupo_reacoes;
 *   DROP TABLE gestor.chat_grupo_mensagens;
 *   DROP TABLE gestor.chat_grupo_membros;
 *   DROP TABLE gestor.chat_grupos;
 *   ALTER TABLE gestor.mensagens DROP COLUMN editada_em;
 *   ALTER TABLE gestor.anexos DROP CONSTRAINT CK_anexos_dono_tipo;
 *   ALTER TABLE gestor.anexos ADD CONSTRAINT CK_anexos_dono_tipo CHECK
 *     (dono_tipo IN ('mensagem','tarefa','comentario','projeto','mural'));
 */

IF COL_LENGTH('gestor.mensagens', 'editada_em') IS NULL
  ALTER TABLE gestor.mensagens ADD editada_em DATETIMEOFFSET(3) NULL;
GO

IF OBJECT_ID('gestor.chat_grupos', 'U') IS NULL
  CREATE TABLE gestor.chat_grupos (
    id UNIQUEIDENTIFIER NOT NULL
      CONSTRAINT DF_chat_grupos_id DEFAULT (newsequentialid()),
    nome NVARCHAR(80) NOT NULL,
    foto_anexo_id UNIQUEIDENTIFIER NULL,
    historico_aberto BIT NOT NULL
      CONSTRAINT DF_chat_grupos_hist DEFAULT (0),
    criado_por INT NOT NULL,
    criado_em DATETIMEOFFSET(3) NOT NULL
      CONSTRAINT DF_chat_grupos_em DEFAULT (sysdatetimeoffset()),
    excluido_em DATETIMEOFFSET(3) NULL,
    excluido_por INT NULL,
    CONSTRAINT PK_gestor_chat_grupos PRIMARY KEY CLUSTERED (id)
  );
GO

IF OBJECT_ID('gestor.chat_grupo_membros', 'U') IS NULL
  CREATE TABLE gestor.chat_grupo_membros (
    grupo_id UNIQUEIDENTIFIER NOT NULL,
    pessoa_id INT NOT NULL,
    admin BIT NOT NULL
      CONSTRAINT DF_chat_gm_admin DEFAULT (0),
    entrou_em DATETIMEOFFSET(3) NOT NULL
      CONSTRAINT DF_chat_gm_em DEFAULT (sysdatetimeoffset()),
    lida_ate DATETIMEOFFSET(3) NULL,
    saiu_em DATETIMEOFFSET(3) NULL,
    saiu_por INT NULL,
    CONSTRAINT PK_chat_grupo_membros PRIMARY KEY CLUSTERED (grupo_id, pessoa_id),
    CONSTRAINT FK_chat_gm_grupo FOREIGN KEY (grupo_id)
      REFERENCES gestor.chat_grupos(id)
  );
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
                WHERE name = 'IX_chat_gm_pessoa'
                  AND object_id = OBJECT_ID('gestor.chat_grupo_membros'))
  CREATE NONCLUSTERED INDEX IX_chat_gm_pessoa
    ON gestor.chat_grupo_membros (pessoa_id)
    WHERE saiu_em IS NULL;
GO

IF OBJECT_ID('gestor.chat_grupo_mensagens', 'U') IS NULL
  CREATE TABLE gestor.chat_grupo_mensagens (
    id UNIQUEIDENTIFIER NOT NULL
      CONSTRAINT DF_chat_gmsg_id DEFAULT (newsequentialid()),
    grupo_id UNIQUEIDENTIFIER NOT NULL,
    de_pessoa_id INT NOT NULL,
    corpo NVARCHAR(MAX) NULL,
    evento NVARCHAR(20) NULL,
    em DATETIMEOFFSET(3) NOT NULL
      CONSTRAINT DF_chat_gmsg_em DEFAULT (sysdatetimeoffset()),
    resposta_de UNIQUEIDENTIFIER NULL,
    editada_em DATETIMEOFFSET(3) NULL,
    CONSTRAINT PK_chat_grupo_mensagens PRIMARY KEY CLUSTERED (id),
    CONSTRAINT FK_chat_gmsg_grupo FOREIGN KEY (grupo_id)
      REFERENCES gestor.chat_grupos(id)
  );
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes
                WHERE name = 'IX_chat_gmsg_grupo'
                  AND object_id = OBJECT_ID('gestor.chat_grupo_mensagens'))
  CREATE NONCLUSTERED INDEX IX_chat_gmsg_grupo
    ON gestor.chat_grupo_mensagens (grupo_id, em DESC);
GO

IF OBJECT_ID('gestor.chat_grupo_reacoes', 'U') IS NULL
  CREATE TABLE gestor.chat_grupo_reacoes (
    mensagem_id UNIQUEIDENTIFIER NOT NULL,
    pessoa_id INT NOT NULL,
    emoji NVARCHAR(16) NOT NULL,
    em DATETIMEOFFSET(3) NOT NULL
      CONSTRAINT DF_chat_greac_em DEFAULT (sysdatetimeoffset()),
    CONSTRAINT PK_chat_grupo_reacoes PRIMARY KEY CLUSTERED (mensagem_id, pessoa_id),
    CONSTRAINT FK_chat_greac_mensagem FOREIGN KEY (mensagem_id)
      REFERENCES gestor.chat_grupo_mensagens(id) ON DELETE CASCADE
  );
GO

-- A restrição de dono do anexo, com os dois tipos novos. Só troca se ainda
-- for a antiga (sem 'msg_grupo'). Numa transação: tirar a antiga e pôr a nova
-- acontecem juntas, ou nenhuma — a tabela nunca fica sem a restrição.
SET XACT_ABORT ON;
BEGIN TRAN;
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                WHERE name = 'CK_anexos_dono_tipo'
                  AND parent_object_id = OBJECT_ID('gestor.anexos')
                  AND definition LIKE '%msg_grupo%')
BEGIN
  IF EXISTS (SELECT 1 FROM sys.check_constraints
              WHERE name = 'CK_anexos_dono_tipo'
                AND parent_object_id = OBJECT_ID('gestor.anexos'))
    ALTER TABLE gestor.anexos DROP CONSTRAINT CK_anexos_dono_tipo;
  ALTER TABLE gestor.anexos ADD CONSTRAINT CK_anexos_dono_tipo CHECK
    (dono_tipo IN ('mensagem', 'tarefa', 'comentario', 'projeto', 'mural', 'grupo', 'msg_grupo'));
END
COMMIT;
GO

/*
 * Chat: responder e reagir numa mensagem (30/11/2026).
 *
 * Pedido do usuário: no chat, poder reagir a uma mensagem com um emoji e
 * responder a uma mensagem — a resposta mostra a citada no topo e, ao clicar
 * nela, a conversa rola até a original e a destaca por uns segundos.
 *
 *   mensagens.resposta_de      a mensagem que esta responde. NULL = mensagem
 *                              comum (todas as que já existem). Sem chave
 *                              estrangeira de propósito: a coluna nasce vazia e
 *                              o servidor confere, ao gravar, que a citada é da
 *                              mesma conversa.
 *   mensagem_reacoes           uma reação por pessoa por mensagem, igual a
 *                              mural_comentario_reacoes. Some junto com a
 *                              mensagem.
 *
 * Só ACRESCENTA, e só no schema gestor. A coluna nova nasce vazia, então nada
 * muda nas mensagens existentes nem no código que está no ar hoje (ele não lê
 * a coluna nem a tabela nova).
 *
 * Pode rodar mais de uma vez: cada passo confere se já foi feito.
 *
 * Para desfazer:
 *   DROP TABLE gestor.mensagem_reacoes;
 *   ALTER TABLE gestor.mensagens DROP COLUMN resposta_de;
 */

IF COL_LENGTH('gestor.mensagens', 'resposta_de') IS NULL
  ALTER TABLE gestor.mensagens ADD resposta_de UNIQUEIDENTIFIER NULL;
GO

IF OBJECT_ID('gestor.mensagem_reacoes', 'U') IS NULL
  CREATE TABLE gestor.mensagem_reacoes (
    mensagem_id UNIQUEIDENTIFIER NOT NULL,
    pessoa_id INT NOT NULL,
    emoji NVARCHAR(16) NOT NULL,
    em DATETIMEOFFSET(3) NOT NULL
      CONSTRAINT DF_msg_reacoes_em DEFAULT (sysdatetimeoffset()),
    CONSTRAINT PK_gestor_mensagem_reacoes PRIMARY KEY CLUSTERED (mensagem_id, pessoa_id),
    CONSTRAINT FK_msg_reacoes_mensagem FOREIGN KEY (mensagem_id)
      REFERENCES gestor.mensagens(id) ON DELETE CASCADE
  );
GO

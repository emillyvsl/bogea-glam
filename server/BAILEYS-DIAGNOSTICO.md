# Diagnóstico do WhatsApp em 21/12/2026

## Segunda etapa — evidências do Railway e auditoria da rc14

**CONFIRMADO nos logs fornecidos.** Em Rio Branco, houve 428 às 14h11min02,899, tentativa às 14h11min04,922 e abertura às 14h11min05,560. A recuperação levou 2,661 s. A amostra seguinte chegou 11,438 s depois. Ela pode incluir parte do intervalo anterior. Os registros das 14h12 e 14h13 confirmam a continuidade da anomalia. A intervenção manual anterior foi às 13h31min53. O HTTP 200 e os checkpoints normais são compatíveis com uma falha parcial. Não comprovam a consistência das chaves ou a ausência de pressão de recursos.

**CONFIRMADO no código local.** As dez amostras somam 73.700 Bad MAC e 1.918 falhas, razão de 38,43 para 1. A série tem lacunas e intervalos de duração diferente. Não extrapolar para totais por hora. Em src/signal-log-privacy.js, protectSignalLogs intercepta uma vez o console por processo. Cada linha Bad MAC incrementa badMac. A linha de esgotamento de sessões incrementa decryptFailures. Os totais começam em zero no processo. Em src/baileys-whatsapp.js, record calcula diferenças desde o evento anterior e avança a referência inclusive em abertura, encerramento e atualização do estado. Uma reconexão não zera o total. Falta confirmar o SHA para aplicar essa semântica com certeza à produção.

**PROVÁVEL.** Em libsignal/src/session_cipher.js, decryptWithSessions percorre sessões candidatas. Ao esgotá-las, emite uma falha geral e um erro por tentativa. Em session_record.js o limite de retenção é 40. Se várias candidatas falham com Bad MAC, o mesmo envelope pode gerar dezenas de linhas. A razão observada é compatível com essa amplificação. Ela não mede pessoas, mensagens distintas ou o número exato de sessões. O mecanismo não explica sozinho por que tantas tentativas falham.

**CONFIRMADO na biblioteca instalada.** Socket/messages-recv.js usa MessageRetryManager e msgRetryCounterCache. Defaults/index.js define maxMsgRetryCount em 5, retryRequestDelayMs em 250 ms, cache recente e recriação automática habilitados. O gerenciador da rc14 apaga o contador em markRetryFailed. Uma nova entrega do mesmo ID pode iniciar outro ciclo. O teste reproduziu o reinício do contador no gerenciador real, sem rede. Um socket novo também perde o histórico local desse gerenciador. Apenas fornecer um cache externo não resolve o caminho da rc14. Não foram alterados os limites da biblioteca nem desativadas as solicitações de recuperação.

**PENDENTE em produção.** Medir reentregas, limites atingidos, falhas de mapeamento LID/PN, estado desatualizado de dispositivos e envios interrompidos ao gravar. Verificar se volume de mensagens acumuladas, CPU, atraso do processo ou perda da trava coincidem com 428. O código 428 isolado indica fechamento do transporte. Não comprova invalidação, causalidade criptográfica ou necessidade de pareamento. Não há evidência de sincronização repetitiva do histórico pela aplicação.

### Armazenamento, eventos e recuperação

- **CONFIRMADO.** AuthenticationState já usa creds e keys, BufferJSON e restauração protobuf de app-state-sync-key. As dez categorias de Types/Auth.d.ts passaram em PostgreSQL com dados fictícios. Foram verificadas pre-key, session, sender-key, sender-key-memory, app-state-sync-key, app-state-sync-version, lid-mapping, device-list, tctoken e identity-key. Uint8Array volta como Buffer compatível com Uint8Array. O sinal null mantém a semântica contratual de remoção explícita pelo protocolo. Nenhuma limpeza automática foi acrescentada.
- **CONFIRMADO.** Socket/socket.js adiciona addTransactionCapability. O sistema não usa makeCacheableSignalKeyStore. A biblioteca mantém o cache transacional. Não há um segundo cache do aplicativo a invalidar. O adaptador serializa gravações, verifica posse dentro da transação e espera escritas anteriores nas leituras. O teste de nova leitura após atualização confirmou o valor mais recente. Credenciais e lotes de chaves são transações separadas. Um encerramento forçado entre elas continua sendo um risco.
- **CONFIRMADO e corrigido.** keys.set retinha referências mutáveis até executar a fila. Agora captura os valores cifrados no momento da chamada, como saveCreds já fazia. O teste altera o Uint8Array antes da conclusão e verifica o conteúdo original, além de três escritas concorrentes na mesma chave. A leitura em um armazenamento já fechado é recusada. O teste de posse rejeitou a escrita da instância antiga.
- **CONFIRMADO.** A aplicação não registra messages.upsert ou messaging-history.set. syncFullHistory continua falso e shouldSyncHistoryMessage recusa o histórico. Isso não impede que o protocolo receba notificações antigas ou reentregas. getMessage consulta até 100 mensagens próprias, por até uma hora, e agora ignora gerações encerradas. O cache interno da biblioteca tem ciclo próprio. As três assinaturas do aplicativo são removidas ao encerrar.
- **CONFIRMADO e corrigido.** O vínculo salvo não prova validade. O 500 admitia repetição ilimitada. Agora há até cinco retomadas automáticas com vínculo legível, sem bloqueio anterior. O sexto 500 no ciclo suspende e exige inspeção. O limite é uma escolha operacional local. O PostgreSQL reconstitui a contagem pelo histórico desde o último marco de dois minutos de transporte ou remoção autorizada. Quedas 428 não consomem a cota. O marco reinicia o orçamento de transporte e não certifica saúde. Um 500 isolado não comprova revogação. 401, incompatibilidade 411, estado ilegível ou sem vínculo não entram nesse ciclo.

### Saúde e observabilidade

**CONFIRMADO.** O marco passou a se chamar “Transporte aberto por 2 minutos”. A API e o painel separam status e health. A janela de operação gira aproximadamente a cada minuto enquanto a trava pertence ao processo. O campo interval descreve a janela concluída, signalWindow a janela parcial. Os campos históricos badMac e decryptFailures continuam sendo diferenças por evento. Não somar os dois formatos. Os totais por processo incluem erros emitidos pelo libsignal sem atribuição confiável ao socket.

O adaptador ILogger usa os nomes presentes em Utils/decode-wa-message.js e Socket/messages-recv.js da rc14. Conta envelopes com falha, IDs únicos por janela até 10.000, pedidos de retry emitidos, limites, falhas de mapeamento, recibos de histórico, atividade de entrada inferida da preparação de recibos e confirmações de saída. Mantém IDs só em memória até a rotação. Não exporta IDs, telefone, conteúdo, parâmetros ou pilhas. O número de IDs é uma aproximação sujeita a IDs ausentes e colisões. A preparação de recibo não garante entrega. A coleta depende dos nomes internos dos eventos de log e precisa ser revalidada em outra versão.

Os resumos têm SHA se fornecido pelo Railway, réplica, geração, contagem de sockets e listeners do aplicativo, posse, duração, recuperação e gravações. O painel mostra saúde e janela atual. O diagnóstico considera a janela atual e a anterior. Os critérios iniciais são locais e precisam de calibração.

| Saúde | Critério |
|---|---|
| unhealthy | Bloqueio por falha ou sessão inválida, falha de escrita, transporte conectado sem posse, 100 Bad MAC, 10 falhas de descriptografia ou 10 envelopes com erro em uma janela |
| degraded | Conectado com anomalias abaixo desses limites, retry, limite de retry ou erro de mapeamento |
| healthy | Conectado com posse, escrita bem-sucedida observada e atividade de entrada ou confirmação recente em até dois minutos, sem os alertas anteriores |
| unknown | Evidência insuficiente, inclusive em período ocioso |

Esses indicadores não reiniciam o socket nem acionam mensagens artificiais. O healthcheck externo segue independente. A tabela de eventos conserva o formato anterior. Os detalhes adicionais são métricas do processo e logs agregados.

### Evidência externa e decisão sobre versão

**CONFIRMADO.** O [PR 3107](https://github.com/WhiskeySockets/Baileys/pull/3107) corrige a perda do limite de retry. As [releases oficiais](https://github.com/WhiskeySockets/Baileys/releases) incluem a correção na 7.2.2 e ajustes para retries concorrentes e solicitações repetidas ao telefone na 7.2.3. A [issue 2520](https://github.com/WhiskeySockets/Baileys/issues/2520) relata sobrecarga e 408. A [issue 2506](https://github.com/WhiskeySockets/Baileys/issues/2506) trata de sender keys ausentes. São relatos distintos do 428 observado. Não demonstram a origem deste incidente.

**PENDENTE.** Avaliar a 7.2.4 em uma branch e sessão exclusivas após validar a rc14. Comparar versões de Node, libsignal, tipos de chaves, logs, LID, API, cache de envio, histórico, migração e retorno ao estado anterior. A compatibilidade descrita entre versões consecutivas não assegura o salto desde rc14. O projeto envia texto, portanto a restrição de buttonsMessage não afeta diretamente esse fluxo. Avaliar também os avisos de segurança das releases antes de publicar. Não houve atualização ou patch de dependência.

### Resultado da segunda etapa

**CONFIRMADO.** 103 testes passaram antes das mudanças. Na rodada final passaram os mesmos 103 e cinco novos, total de 108, zero falhas e zero ignorados. Novos cenários cobrem o gerenciador de retry real local, saúde e privacidade, histórico e callbacks antigos, retomada 428 sob falhas e limite de 500 entre processos simulados. O teste de integração separado passou em PostgreSQL local com transporte simulado. Incluiu as dez categorias, mutação, concorrência, leitura atualizada, posse, bloqueio e reinício em processo separado. O PostgreSQL descartável foi encerrado. O build Vite passou com aviso de pacote de 517,77 kB.

Arquivos desta etapa em server incluem src/baileys-auth.js, src/baileys-owner.js, src/baileys-whatsapp.js, src/baileys-health.js, src/baileys.test.js, scripts/check-baileys-owner.js e os dois relatórios. No painel foi alterado ../client/src/baileys-settings.jsx. Nenhuma nova migração ou variável obrigatória. **PENDENTE** o [ensaio real de 48 a 72 horas](BAILEYS-DEPLOY.md), a confirmação do SHA e a correlação com métricas de produção.

## Registro da primeira etapa

**A causa diária ainda está aberta.** O checkout principal está em 312d525. A revisão homologada 86f78d1 está na branch fix/baileys-sessoes, cuja base atual é f59fbdd. As mudanças deste relatório estão no diretório de trabalho dessa branch. Não houve publicação, merge, leitura da sessão real ou operação no banco de produção.

## Evidência local

- Na main o fechamento 401 apaga registros e falta a trava distribuída. Na revisão 86f78d1, um 500 suspende a retomada. f59fbdd permite três tentativas em determinadas condições e ainda bloqueia no primeiro 500 durante a abertura. Oito quedas transitórias também esgotavam a recuperação. A perda da conexão dedicada da trava deixava o serviço parado. Esses caminhos explicam como uma queda pode exigir intervenção. Nenhum deles comprova o gatilho diário.
- O healthcheck /api/health consulta o banco independentemente do WhatsApp. A indisponibilidade do banco pode afetar o deploy. O serviço mantém uma conexão PostgreSQL dedicada à trava e usa Prisma nas transações de credenciais. O armazenamento de autenticação independe do disco do Railway.
- Em server/package.json, server/package-lock.json e node_modules foi confirmada a versão @whiskeysockets/baileys 7.0.0-rc14. Sem atualização. Conferidos DisconnectReason, socket.end, onWhatsApp, sendMessage com messageId, mensagens e eventos no pacote instalado.
- Referências consultadas em [Introdução](https://baileys.wiki/), [Quickstart](https://baileys.wiki/quickstart), [Produção](https://baileys.wiki/production), [Conexão](https://baileys.wiki/concepts/connection), [Sessões](https://baileys.wiki/authentication/session-management), [Eventos](https://baileys.wiki/concepts/events), [repositório oficial](https://github.com/WhiskeySockets/Baileys) e [encerramento no Railway](https://docs.railway.com/deployments/deployment-teardown).

## Dados necessários para fechar o incidente

Solicitar ao operador o SHA em execução, identificadores de deployment e réplica, horários UTC de pelo menos duas quedas e respectivas recuperações. Para cada ocorrência, reunir os 30 minutos anteriores e posteriores com dados sanitizados.

1. Eventos da API e de baileys_connection_events com horário, código, motivo, tentativa, retry_at, recovery_required, bad_mac e decrypt_failures. Verificar se há conexão aberta após a queda na mesma instância.
2. Eventos de build, deploy, SIGTERM, exit code, OOM, restart, healthcheck e suspensão do Railway. Exportar gráficos de RAM, CPU e rede no mesmo fuso e limites do plano. Comparar o início de cada processo com o último evento do socket.
3. Métricas de conexões, espera de pool, latência, bloqueios, reinicializações e erros PostgreSQL. Conferir se a conexão é direta, se houve troca de backend e se existe uma única trava concedida para (5241,7001).
4. Número de réplicas, região, sobreposição, drenagem, política de reinício, configuração de inatividade, nomes das variáveis configuradas e versão das migrações. Confirmar se o telefone ainda mostra o dispositivo vinculado. Omitir segredos, URLs de conexão, números de telefone, objetos Signal, QR, mensagens e dados de clientes.

## Alterações e classificação

| Arquivo em server, salvo indicação | Mudança |
|---|---|
| src/baileys-whatsapp.js | Reconexão progressiva com variação aleatória, retomada da trava, supervisão do transporte, remoção de listeners, telemetria, histórico e recibos |
| src/baileys-auth.js | Captura das credenciais antes de enfileirar e até duas novas tentativas para falhas transitórias selecionadas do Prisma |
| src/baileys-send.js | Validação, tratamento do JID retornado, presença opcional, uma pausa, callback assíncrono e causa preservada |
| src/baileys-dispatch.js, src/app.js, src/notifications.js, src/birthdays.js | Reserva única por operação e registro de confirmação, entrega, leitura, falha e incerteza |
| src/index.js, src/shutdown.js | Drenagem única com limite de 25 segundos, sem logout |
| prisma/schema.prisma e prisma/migrations/202612210001_baileys_dispatch/migration.sql | Tabela aditiva e índices para operações e recibos |
| ../client/src/baileys-settings.jsx | Estado, horários, recuperação, fila de avisos, autenticação e recibos recentes |
| src/baileys.test.js e scripts/check-baileys-owner.js | Testes simulados e integração PostgreSQL |
| BAILEYS-DEPLOY.md e este relatório | Publicação, limites e reversão |

408 representa connectionLost ou timedOut. 428 indica connectionClosed, 503 unavailableService e 515 restartRequired. Todos admitem retomada. 500 badSession com vínculo salvo segue recuo progressivo, inclusive na abertura. Não há pareamento automático. 401 loggedOut indica vínculo encerrado. 411 multideviceMismatch exige verificação da compatibilidade. 403 forbidden e 440 connectionReplaced suspendem as tentativas para inspeção. Credenciais ilegíveis ou incompletas e falhas persistentes de escrita bloqueiam a retomada normal. A ação explícita de remover vínculo continua destrutiva.

Para compatibilidade, status mantém os rótulos da interface e phase distingue stopping, authentication_required e session_invalid. A trilha no banco preserva os eventos de conexão. A identificação do socket, duração, última gravação e tempos de recuperação são métricas do processo. O contador de avisos considera notificações Na fila, incluindo as futuras. O total de aniversários não entra nessa contagem.

## Contrato de envio e limites

Os POSTs de mensagem manual e de teste via Baileys requerem operationId no JSON ou Idempotency-Key no cabeçalho, com 16 a 80 caracteres alfanuméricos, hífen ou sublinhado. Usar UUID opaco e reutilizar a mesma chave ao repetir a operação. A tela gera o UUID. Atualizar outros consumidores antes de ativar a revisão. A mesma chave registrada retorna 409. Um novo UUID é uma nova operação, inclusive após recarregar o formulário.

As filas usam o ID persistente do aviso ou aniversário. A reserva anterior a sendMessage começa como inconclusiva. Uma queda nesse limite pode exigir conferência mesmo sem transmissão. Falha antes da submissão por indisponibilidade permite retorno do aviso à fila. A fila automática é consultada por minuto, respeitando consentimento e validade do aviso. O envio manual desconectado é recusado. Não há garantia de entrega exatamente uma vez. O status da fila registra submissão e a tabela baileys_dispatch registra recibos posteriores. Um ID por si só não comprova entrega. Recibos podem faltar, inclusive quando o destinatário desativa a leitura. Não apagar reservas enquanto houver possibilidade de repetição da operação.

## Validação local

- Node 20.16.0, testes de server/src/*.test.js com URL local, 103 aprovados, zero falhas e zero ignorados. Eventos, destinatários, sockets, sinais SIGTERM e falhas de transporte simulados. Não foi enviado sinal real por um supervisor Linux.
- scripts/check-baileys-owner.js passou em PostgreSQL local descartável. Foram aplicados SQLs de autenticação, eventos, auditoria e operações em esquema isolado. Foram exercitados disputa, perda e remoção da trava, queda silenciosa, gravação e restauração de credenciais e chaves sintéticas, rejeição de gravação antiga, concorrência de reservas, recibos fora de ordem e novo processo com bloqueio 401. Última rodada com 41 ms até parada do transporte simulado após ruptura explícita e 4526 ms após silêncio. O servidor de teste foi encerrado.
- Prisma validate e build Vite passaram. Vite avisou sobre o pacote JavaScript de 517,23 kB. Interface sem teste visual em navegador. Sem conta real de homologação, sem ensaio de 24 a 72 horas e sem confirmação do comportamento do Railway.

## Publicação condicionada à homologação e autorização

Seguir [o plano detalhado](BAILEYS-DEPLOY.md). Manter DATABASE_URL direta, BAILEYS_AUTH_ENCRYPTION_KEY original, WHATSAPP_PROVIDER=baileys, APP_ORIGIN e REMINDERS_ENABLED conforme a operação. BAILEYS_TYPING_DELAY_MS tem padrão 3000, mínimo 1000 e máximo 10000. Essas configurações já eram usadas pelo código. BAILEYS_AUTO_RESUME existe na branch e deve ser conferida na infraestrutura. Nenhum novo segredo necessário. Os valores reais não foram consultados.

Recomenda-se uma réplica sempre ativa, reinício em falha com alertas, folga de CPU e memória baseada nos gráficos, /api/health, RAILWAY_DEPLOYMENT_OVERLAP_SECONDS=0 e RAILWAY_DEPLOYMENT_DRAINING_SECONDS=120. A trava não protege contra uma revisão antiga sem o mesmo mecanismo ou cópias da sessão em outro banco. Partições, pausas do processo e SIGKILL podem interromper escritas em andamento.

1. Homologar com banco, chave e sessão próprios durante pelo menos 24 horas, idealmente 72. Registrar a cada minuto fase, posse da trava, fila e recursos. Exercitar queda de rede, retomada após deploy, indisponibilidade do banco e reinício ordenado. Exigir ausência de pareamento indevido, duplicidade e concorrência.
2. Após aprovação, revisar backup e migrações pendentes. Além da nova 202612210001_baileys_dispatch, conferir 202612200001_baileys_events e 202612200002_baileys_audit. Publicar API pausada e painel compatível. Só retomar após a saída da instância antiga.
3. Conferir SHA, réplica única, healthcheck, trava, abertura, estabilidade de dois minutos, persistência, retomada da fila, confirmação de envio autorizado e métricas por 24 a 72 horas. Investigar qualquer sequência de 500 persistentes, 401, 440, Bad MAC ou falha de gravação.
4. Em regressão, pausar a revisão compatível e voltar ao deployment pausado validado. Manter o banco, as tabelas aditivas e a chave. Não voltar diretamente à main sem trava, restaurar credenciais antigas, executar logout ou repetir operações inconclusivas.

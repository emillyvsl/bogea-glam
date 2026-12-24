# Diagnóstico do WhatsApp em 21/12/2026

## Leitura dos logs da branch 7.2.4

Filtrar por [baileys] e correlacionar at em UTC, sha, instance e socketId. O primeiro diagnóstico por etapa e código aparece como event=diagnostic. diagnostic.summary contabiliza as repetições adicionais. A janela é de até um minuto, com fechamento periódico enquanto a instância detém a trava. Antes da criação do socket, usar a etapa e a tentativa para identificar a falha. UNKNOWN indica que a biblioteca não entregou um código reconhecido. Nunca registrar a exceção bruta para preencher esse campo.

| Campo ou etapa | Interpretação e próxima verificação |
|---|---|
| config.initial_lid_sync_disabled | A 7.2.4 detectou que todos os tipos de histórico foram recusados. Pode perder mapeamentos iniciais LID/PN. Conferir lid.mapping e lid.own_session em homologação. O aviso não prova a causa das quedas. |
| interval.decryptByCause | Contagens por janela. BAD_MAC indica falha de autenticação da mensagem, NO_SESSION ausência de sessão compatível, MISSING_PRE_KEY falta de pré-chave, DUPLICATE_MESSAGE mensagem já processada, INVALID_SESSION registro ilegível. Comparar com uniqueAffected, retries e limits. |
| keepalive.failed, keepalive.closed, connection.stream, frame.decode | Correlacionar com lastClose.code do WhatsApp e lastClose.transportCode, por exemplo ECONNRESET ou ETIMEDOUT. Não concluir que o vínculo foi perdido apenas pela queda do transporte. |
| auth.lookup, auth.load, auth.decode | Verificar disponibilidade do banco, configuração da chave e integridade do estado salvo. Não substituir credenciais. |
| auth.credentials, auth.signal_keys | O sufixo .retry indica nova tentativa de gravação. P1001 indica banco inacessível, P2024 espera pelo pool e P2034 conflito de escrita ou deadlock. |
| lock.verify, lock.heartbeat_timeout, lock.connection_closed, lock.write_fence | Conferir a conexão dedicada e a posse antes de retomar. |
| send.lookup, presence.composing, presence.paused, send.preflight | Falhas de preparação. Uma indisponibilidade da presença não bloqueia por si só o envio. |
| send.outcome_unknown, send.submitted_persistence | O primeiro indica resultado incerto após a tentativa e o segundo indica submissão com falha ao registrar. Conferir antes de repetir. |

Validação adicional com 118 testes aprovados e integração em PostgreSQL local descartável. A rajada sintética de 10.000 falhas mais um Bad MAC ficou agregada sem imprimir identificadores ou uma linha por falha. O logger não habilita histórico ou modifica o comportamento da recuperação.

## Terceira etapa — atualização isolada para 7.2.4

**Decisão atual — PENDENTE de homologação real. Não publicar.** Os resultados abaixo substituem a avaliação preliminar da segunda etapa. Preservamos os dois relatórios anteriores como histórico.

### Procedência e comparação

**CONFIRMADO.** A implementação corrigida partiu de f59fbdda9668df99160c175a8036e46aa22b56c3 mais as alterações locais das duas etapas anteriores. A baseline completa foi registrada em fix/baileys-sessoes no SHA 0b7e4e4f5900c7a122e27efd3d87d2ae7a8bd48d. A branch test/baileys-upgrade usa outro worktree, .baileys-upgrade, com instalação independente. Nenhum push ou merge.

O [registro oficial npm](https://registry.npmjs.org/@whiskeysockets%2fbaileys/7.2.4) declara o repositório WhiskeySockets/Baileys, assinaturas e atestado de proveniência. O gitHead e o commit da [tag anotada v7.2.4](https://github.com/WhiskeySockets/Baileys/releases/tag/v7.2.4) coincidem em e3e205501c4f74157332651ea75fa6b7a195c549. O SHA-512 calculado sobre o pacote antes da instalação coincidiu com dist.integrity e com o lock. Não foi realizada validação independente da cadeia de atestados.

| Item | Baseline corrigida | Branch de teste |
|---|---|---|
| Baileys exato | 7.0.0-rc14 | 7.2.4 |
| libsignal | 6.0.0 | 7.0.1 com Rust/WASM, baileys-core 0.6.1 e protococktail 3.1058448691.0 |
| Após cinco incrementos e markRetryFailed | O contador é removido e aceita outro ciclo | O orçamento permanece esgotado e tryIncrement recusa nova tentativa |
| Reconexão | Gerenciador local sem recuperação do contador | Cache compartilhado entre sockets do mesmo processo, até 10.000 entradas, uma hora após a última escrita |
| Regressão | 108 de 108 | 107 de 108 na primeira execução, 108 de 108 após atualizar a expectativa do defeito |
| Novos testes | Não aplicável | 6 aprovados, total de 114, zero falhas ou ignorados |
| PostgreSQL local | 10 categorias na etapa anterior | 11 categorias, incluindo message-secret e enumeração paginada de IDs |
| Migração da conta e rollback ao vivo | Pendente | Pendente |

**CONFIRMADO.** Node local 20.16.0 atende ao mínimo 20 do pacote. O backend é JavaScript ESM, sem compilação TypeScript ou Dockerfile versionado. A API mantém o import padrão, AuthenticationState, BufferJSON, creds.update, messages.update, connection.update, códigos 401/403/408/411/428/440/500/503/515, sendMessage, onWhatsApp com telefone, presença e getMessage. A construção e o encerramento do socket real foram exercitados com autoConnect desativado, sem rede. Em operação, o padrão autoConnect mantém a aplicação responsável por recriar o socket. A nova política interna de reconexão se aplica ao modo manual. Não foi introduzido um segundo supervisor.

O lock preserva as demais dependências diretas, inclusive Prisma 6.12.0, pg e pino. A instalação limpa com npm ci --ignore-scripts e geração explícita do cliente Prisma passou. O npm avisou da depreciação de uuid 9.0.1 transitiva. Não houve atualização genérica. A versão efetiva de Node e os limites do Railway continuam pendentes.

### Evidências no código e nas releases

- **CONFIRMADO.** [PR 3107](https://github.com/WhiskeySockets/Baileys/pull/3107) conserva o limite e recupera a contagem compartilhada. [PR 3113](https://github.com/WhiskeySockets/Baileys/pull/3113) revisa quando solicitar reenvio. [PR 3142](https://github.com/WhiskeySockets/Baileys/pull/3142) evita pedidos redundantes ao telefone. [PR 3149](https://github.com/WhiskeySockets/Baileys/pull/3149) utiliza diretamente o incremento protegido pelo lock. Não há patch local dessas rotinas.
- **CONFIRMADO.** O [PR 3146](https://github.com/WhiskeySockets/Baileys/pull/3146) encerra a conexão em falha ou timeout do ping. Socket/socket.js protege o timer por geração e trata a retomada das mensagens offline em lotes. A fila PostgreSQL da aplicação é independente. O ensaio não simulou a rede real do WhatsApp nem o atraso real da fila remota.
- **CONFIRMADO.** A [migração 7.1](https://baileys.wiki/migration/v7-1-0) troca a implementação Signal e a emissão de erros. A [migração 7.2](https://baileys.wiki/migration/v7-2-0) exige message-secret. O adaptador genérico já armazena essa categoria cifrada. listIds consulta somente IDs e ajuda a localizar sessões PN legadas na resolução LID. Mantêm-se as transações, verificação de posse, BufferJSON e hidratação protobuf. Nenhuma migração SQL adicional nesta etapa.
- **CONFIRMADO.** As [releases oficiais](https://github.com/WhiskeySockets/Baileys/releases) incluem correções de exposição de dados de sessão no libsignal antigo e restrições ao reenvio de mensagens recebidas. O fallback getMessage confere origem e destino exato. Um alias PN/LID divergente pode causar uma ausência segura no cache e deve ser testado. A 7.2.4 rejeita buttonsMessage. O sistema envia texto e não usa esse formato. Referências adicionais no [guia oficial](https://baileys.wiki/) e no [Quickstart](https://baileys.wiki/quickstart).
- **CONFIRMADO.** A telemetria passa a contar erros estruturados de descriptografia por envelope, incluindo indicações explícitas de Bad MAC. Os totais antigos refletiam tentativas internas por sessão. Não comparar volumes brutos entre versões como prova de melhora. Medir também IDs distintos, falhas por janela, recuperação e entrega observada.

### Reprodutibilidade e limites

Em cada diretório server, executar os arquivos src/*.test.js com node --test em ambiente isolado. A baseline mantém o teste original. A atualização preserva os cinco incrementos, a verificação de limite e markRetryFailed e inverte somente o resultado esperado da regressão, com uma verificação adicional de tryIncrement. A contagem sintética do teste de saúde desconta os três erros já contabilizados pelo logger novo.

**CONFIRMADO.** Nos dois testes adicionais com o gerenciador ligado e desligado, o código original de Socket/messages-recv.js executou sendRetryRequest com o transporte substituído em um worker de testes. Duas solicitações antes da troca, depois 20 concorrentes, resultaram nos recibos 1 a 5 e 17 bloqueios. Mais uma troca e uma nova tentativa mantiveram o total em cinco. O teste não acessou o WhatsApp. Os outros quatro testes novos verificaram limite e expiração do cache, privacidade dos erros, construção do socket e proteção do monitor. O cache não sobrevive à troca de processo, expiração ou expulsão por capacidade. Não há garantia de limite global perpétuo.

**CONFIRMADO.** O script check-baileys-owner.js exercitou PostgreSQL descartável real, migrações existentes, registros fictícios, concorrência, rejeição de escrita antiga, posse, perda de conexão, reinício e retenção. O transporte foi simulado. Fixtures binárias não constituem uma conta vinculada.

**PROVÁVEL.** O formato legado padrão de libsignal 7 e o suporte de leitura ao estado anterior favorecem a migração. O README do pacote descreve testes com 6.0.1, enquanto a baseline usa 6.0.0. Não extrapolar essa evidência para todos os registros, sessões com chaves pendentes ou retorno após gravações novas.

**PENDENTE.** Não foi disponibilizada conta exclusiva vinculada pela rc14 com banco de homologação e destinatário autorizado. Não houve pareamento, envio, recebimento, confirmação real, backup de sessão, troca de versão ao vivo, rollback real ou teste de 48 a 72 horas. A persistência de formato e o teste de retry não comprovam a correção da queda diária. Seguir [o roteiro de homologação e reversão](BAILEYS-DEPLOY.md).

### Arquivos desta etapa em server

- package.json e package-lock.json fixam a versão.
- src/baileys-auth.js, src/baileys-retries.js, src/baileys-whatsapp.js e src/baileys-health.js adaptam armazenamento, cache e contadores.
- src/baileys.test.js, src/baileys-upgrade.test.js, scripts/retry-transport-loader.js e scripts/check-baileys-owner.js validam a integração.
- scripts/baileys-soak.js, BAILEYS-DIAGNOSTICO.md e BAILEYS-DEPLOY.md preparam a homologação.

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

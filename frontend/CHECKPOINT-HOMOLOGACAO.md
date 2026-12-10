# Checkpoint de homologação — 10/12/2026

Branch: `feature/marcus-frontend-ux`. Modelo `0.1.0`; dataset `0.1.0-seed`, estado `preliminary_seed`.

## Evidências

- A validação manual informada pelo usuário confirmou integração com a API, cinco resultados, três KPIs, Tornado e dez premissas, em 400 e 456 px, sem erros visíveis no console.
- Em Chrome DevTools, foram inspecionados o formulário em 320 px, os resultados e cards em 360 e 390 px, e a composição geral em 768, 1024 e 1440 px. Em larguras maiores, o zoom automático «Fit» limitou a avaliação de legibilidade. Não foi medida a largura de rolagem de toda a página em cada resolução.
- Em 320 px, Tab levou da utilização ao seletor, ao botão e à tabela, com foco visível; as setas moveram a tabela horizontalmente e Enter expandiu o primeiro item de sensibilidade. Não constitui auditoria completa de teclado ou leitor de tela.
- Para 50 MW, 75% e refrigeração líquida, os 15 valores dos cinco resultados e os três KPIs apresentados na árvore de acessibilidade coincidiram com `POST /api/v1/estimate`. No primeiro item Tornado, as saídas baixo/central/alto foram 3.261.828,37 / 8.335.783,62 / 13.409.738,88 USD/ano; os desvios exibidos foram −5.073.955,25 e +5.073.955,26 USD/ano.
- Na execução anterior: seis testes isolados do cliente e um teste de integração do cliente com a API passaram; o build TypeScript/Vite passou, com aviso de bundle acima de 500 kB. Não houve alterações no código da aplicação desde esse build.
- O backend local respondeu a health e a API real foi utilizada para a comparação acima. Preflights CORS para as origens locais na porta 5173 foram aprovados na execução anterior.

## Pendências e limites

- Completar auditoria de acessibilidade: contraste das cores efetivamente renderizadas, todos os estados de foco, leitor de tela, erros e navegação integral. Uma verificação matemática de duas combinações aproximadas de cores não substitui essa auditoria.
- Confirmar ausência de overflow ao longo de toda a página em 320, 360, 390, 768, 1024 e 1440 px, bem como a legibilidade em escala real nas larguras maiores.
- O dataset é preliminar e suas fontes aguardam curadoria S2-01 pela equipe de Dados.
- Responsabilidade de backend/documentação: para 20 MW, 55% e refrigeração a ar, o exemplo RF10 documenta perda anual central de 8.995.690,37 USD/ano; a API real retornou 8.995.759,49 USD/ano. Investigar e alinhar a documentação ou o modelo pelos respectivos responsáveis, sem alteração unilateral.

Não houve commit, push, merge ou deploy. Backend, motor, dataset e contrato não foram modificados.

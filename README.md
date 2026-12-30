# Mexe Mexe Master

Acompanhador de pontuação para jogos de mesa pensado para uso no celular e no tablet (passando de mão em mão à mesa), com estética de gravura impressa em tinta azul cobalto, sincronização na nuvem via Firebase e otimização de transferências.

## Funcionalidades

- **Pontuação e encerramento por rodada:** vence quem tiver **menos pontos**; o limite é configurável (padrão `100`) e a partida só encerra quando alguém atinge o limite **e todos fecham o mesmo número de rodadas**.
- **Valendo vs. Café com leite:** jogadores *Café com leite* podem estourar o limite da partida, mas não entram no cálculo do multiplicador nem disputam o prêmio.
- **Multiplicador configurável com teto:** o valor do 1º lugar multiplica os pontos dos demais jogadores *Valendo* (limitados ao teto da partida) pelo multiplicador escolhido (padrão `0,25`).
- **Histórico completo e otimizador de transferências:**
  - Visão **Partidas** (ordem cronológica) e visão **Jogadores** (ganhos, perdas e saldo líquido).
  - Seleção de partidas para calcular o **menor número possível de transferências** entre quem perdeu e quem venceu.
- **Personagens medievais:** 12 retratos (6 masculinos e 6 femininos) sem repetição na mesa, seletor separado ao tocar na imagem e evento raro colorido para o líder.
- **Experiência mobile e tablet:** teclado numérico grande, registro de `0` e subtrações no histórico por rodada, tema claro/escuro, opção **Manter tela ligada** (Screen Wake Lock) e suporte a instalação como Web App (PWA).

## Tecnologias

- HTML, CSS e JavaScript (ES Modules) empacotados com `esbuild`
- Servidor estático Node.js (`Express 5`)
- Firebase Authentication (Login com Google) e Cloud Firestore

## Como rodar localmente

### Pré-requisitos
- Node.js 22+ (ou Bun)
- Um projeto próprio no [Firebase](https://console.firebase.google.com/) com **Authentication (Google Sign-In)** e **Cloud Firestore** ativados

### Passo a passo

1. Clone o repositório e instale as dependências:
   ```bash
   git clone https://github.com/Viniciusbz/Mexe-Mexe-Master.git
   cd Mexe-Mexe-Master
   npm install
   ```

2. Crie o arquivo `firebase-applet-config.json` na raiz do projeto a partir do modelo:
   ```bash
   cp firebase-applet-config.example.json firebase-applet-config.json
   ```
   Preencha os campos com os dados do seu próprio Web App Firebase.
   *(Use `"firestoreDatabaseId": "(default)"` caso esteja usando o banco padrão do Firestore.)*

3. Publique as regras de segurança incluídas em `firestore.rules` no seu projeto Firebase para proteger os dados por usuário (`ownerId == request.auth.uid`).

4. Gere o bundle e inicie o servidor local:
   ```bash
   npm run build
   npm start
   ```
   Acesse `http://localhost:8080`.

## Segurança

- `firebase-applet-config.json`, `.firebaserc`, `.env*` e `public/app.bundle.js` estão no `.gitignore` para evitar exposição de chaves ou configurações de produção no repositório.
- O arquivo `firestore.rules` valida autenticação, propriedade (`ownerId`), imutabilidade de campos críticos e limites numéricos/tamanho em todas as coleções (`tables`, `players` e `games`).

## Como contribuir

Contribuições são muito bem-vindas!

1. Faça um **Fork** do projeto.
2. Crie uma branch para sua melhoria (`git checkout -b feat/minha-melhoria`).
3. Teste localmente garantindo que `npm run build` conclua sem erros e que nenhum arquivo sensível foi incluído.
4. Abra um **Pull Request** descrevendo a mudança.

## Licença

Distribuído sob a licença MIT. Veja o arquivo [LICENSE](LICENSE) para mais detalhes.

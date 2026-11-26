# Dados — rolagem interativa

Uma experiência web para rolar dados de RPG em 3D. Escolha um dado, clique ou arraste para lançá-lo e acompanhe o resultado na tela.

## Recursos

- Dados d4, d6, d8, d10, d12 e d20.
- Rolagem por clique, arrasto ou pelas teclas **Espaço** e **Enter**.
- Resultado com opções para copiar ou compartilhar.
- Animações que respeitam a preferência do sistema por movimento reduzido.
- No d4, o resultado é indicado pelo número no vértice superior.

## Tecnologias

- React e TypeScript
- Vite
- Three.js e React Three Fiber
- Motion

## Requisitos

- Node.js 20.19 ou superior, ou 22.12 ou superior
- npm

## Executar localmente

Na pasta do projeto, instale as dependências e inicie o servidor de desenvolvimento:

```bash
npm install
npm run dev
```

Abra o endereço exibido no terminal (por padrão, `http://127.0.0.1:5173`).

## Build de produção

Para validar e gerar os arquivos de produção:

```bash
npm run build
```

Os arquivos são gerados na pasta `dist/`. Para visualizar esse build localmente:

```bash
npm run preview
```

## Estrutura do projeto

```text
src/
  components/Die.tsx  Renderização e animação 3D do dado
  App.tsx             Interface e interação da rolagem
  dice.ts             Geometrias, faces, valores e decoração
  index.css           Estilos da aplicação
```

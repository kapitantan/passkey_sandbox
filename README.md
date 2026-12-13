# Passkey Sandbox

WebAuthn（パスキー）の登録・ログインフローを検証するためのサンドボックスリポジトリ。

## 技術スタック

- **Frontend**: React + TypeScript + Vite
- **Backend**: Express + TypeScript (tsx)
- **DB**: PostgreSQL 17 (Docker)
- **ORM**: Prisma

## 起動方法

### 1. DB（PostgreSQL）

```bash
docker compose up -d
```

コンテナ名: `passkey-postgres` / ポート: `5432`

### 2. Backend

```bash
cd backend
yarn install
yarn dev
```

`http://localhost:3000` で起動。初回はマイグレーションを適用する:

```bash
yarn prisma migrate dev
```

### Prismaマイグレーション

```bash
# リセットする場合
# yarn prisma migrate reset --force
yarn prisma migrate dev --name add-user-id-to-passkeys
yarn prisma generate
yarn prisma migrate status
yarn typecheck
```

### 3. Frontend

```bash
# プロジェクトルートで
yarn install
yarn dev
```

`http://localhost:5173` で起動。

## Playwright CLI でパスキーを試す

DB、Backend、Frontend を起動し、リポジトリのルートで実行する。Playwright CLI は `mise install` で取得する。ブラウザーは Google Chrome を使う。

### JavaScript 版を一つずつ実行

```bash
# 1. テスト用のブラウザーを開く
playwright-cli -s=passkey-demo open --browser=chrome --headed http://localhost:5173/

# 2. 内蔵型の仮想認証器を追加する
playwright-cli -s=passkey-demo --raw run-code --filename=scripts/passkey-cli/setup.js

# 3. 画面からパスキーを登録する。資格情報 ID と登録直後の署名回数を表示する
playwright-cli -s=passkey-demo --raw run-code --filename=scripts/passkey-cli/register.js

# 4. 同じ認証器でログインする。verified: true と署名回数の増加を確認する
playwright-cli -s=passkey-demo --raw run-code --filename=scripts/passkey-cli/login.js

# 5. 一覧の Delete ボタンを押し、このセッションで登録したパスキーを削除する
playwright-cli -s=passkey-demo --raw run-code --filename=scripts/passkey-cli/delete.js

# 6. テスト用のブラウザーと仮想認証器を閉じる
playwright-cli -s=passkey-demo close
```

登録から削除までは同じブラウザーセッションとタブを使う。サーバーのオリジン設定に合わせて `http://localhost:5173/` を開く。削除前にテストが中断した場合、`playwright-` で始まるテスト用のパスキーが DB に残ることがある。

### JavaScript 版を一括実行

```bash
bash scripts/test-passkey-cli.sh
```

同じ手順を画面付きの Chrome で実行し、検証失敗時は非ゼロで終了する。

## 環境変数

`backend/.env` に以下を設定:

```env
DATABASE_URL="postgresql://passkey_user:passkey_password@localhost:5432/passkey_db"
```

# Trolley Driver Station

[メインリポジトリ (zuiken-code/ichosai_2026_trolley)](https://github.com/zuiken-code/ichosai_2026_trolley) の操作・制御用 Driver Station です。

**Web アプリ (GitHub Pages):** https://zuiken-code.github.io/ichosai_2026_trolley_DriverStation/

## 概要

- **FRC (FIRST Robotics Competition) の Driver Station** を強く意識・参考にして設計された Web ベースのロボット制御インターフェースです。
- ロボット競技のように「通信状態確認 (ONLINE / OFFLINE)」「Enable / Disable の切り替え」「Operation Mode (Teleop / Auto) の切り替え」「リアルタイムな通信ログ (API Terminal)」といった直感的な操作・監視機能を提供します。
- PWA (Progressive Web Apps) に対応しており、一度ブラウザで読み込めばオフライン環境（インターネット非接続環境）でも起動可能。ローカル Wi-Fi 経由でロボット（Raspberry Pi）と直接通信できます。

---

## 主な機能

- **FRC ライクな操作感**:
  - 大きなトグルボタンで直感的に切り替えられる **ENABLE / DISABLE**
  - **TELEOP** (手動操縦) / **AUTO** (自律制御) のモード選択
- **接続先 IP 設定 & 永続化**:
  - ロボット（Raspberry Pi 等）の IP アドレスやホスト名を動的に設定可能。
  - 設定内容はブラウザの `localStorage` に保持されます。
- **リアルタイム API Terminal**:
  - 送信したリクエスト（`> POST /api/...`）やレスポンス（`< HTTP 200 ...`）、エラー詳細を即座にターミナル風 UI に表示。
  - 通信トラブルシューティングやデバッグが画面上で完結します。
- **PWA & オフライン起動**:
  - Service Worker により静的アセットがキャッシュされるため、インターネットのない競技会場や野外でもインストール & 起動が可能です（ロボットとの通信はローカルネットワーク直接通信）。

---

## API 仕様・通信フロー解説

この Driver Station は、ロボット側と **シンプルな REST API (HTTP)** で通信を行っています。  
通信処理はすべて [`src/api/client.ts`](src/api/client.ts) に集約されています。

> [!TIP]
> ### 💡 ここを合わせれば他のロボットにも応用可能！
> ロボット側（Raspberry Pi、ESP32、Arduino、ROS 2 等）で以下の **3つのエンドポイント (ポート 8000)** を実装するだけで、トロリー以外の自作ロボットや移動機構・台車などの Driver Station としてもそのまま流用・応用できます。  
> パスやクエリパラメータ、ポート番号、タイムアウトなどを変更したい場合も、[`src/api/client.ts`](src/api/client.ts) を調整するだけで柔軟に対応可能です。

### 通信の基本設定
- **デフォルトポート**: `8000` (`http://<指定IP>:8000`)
- **リクエストタイムアウト**: `4500ms`

### エンドポイント一覧

| 目的 | メソッド | エンドポイント | パラメータ | 解説 |
| :--- | :---: | :--- | :--- | :--- |
| **接続確認 (Status)** | `GET` | `/api/status` | なし | ロボットの死活監視用。応答が返ればヘッダーのステータスバッジが `ONLINE` になります。初回起動時や IP 変更時に自動実行されます。 |
| **動作有効化 (Enable)** | `POST` | `/api/enable` | `?enabled=true` または `?enabled=false` | ロボットの駆動出力や動作可否（Enable / Disable）を制御します。安全のためのフェイルセーフスイッチとして機能します。 |
| **モード切替 (Mode)** | `POST` | `/api/mode` | `?mode=teleop` または `?mode=auto` | 制御モード（手動運転 / 自律動作）を切り替えます。 |

#### レスポンス形式の例
ロボット側は HTTP ステータスコード `200 OK` とともに JSON を返す設計を想定しています。

**成功レスポンス例:**
```json
{
  "success": true,
  "message": "OK"
}
```

**失敗・エラーレスポンス例:**
```json
{
  "success": false,
  "message": "Emergency stop is active"
}
```

> [!NOTE]
> **`message` フィールドについて**  
> 上記の `"message": "OK"` は一例です。`message` の内容は固定ではなく、**送信先のロボットから返される任意の文字列（実行ステータスや失敗・停止の理由など）**がそのまま適用されます。  
> Driver Station 側では主に `"success"` (`true` / `false`) で成否を判定し、ロボットから返ってきた `message` 文字列は画面右側の **API Terminal** やエラー詳細としてそのままリアルタイムに表示されます。

---

## 開発とセットアップ

### 必要要件
- Node.js (v18+)
- npm

### 開発用サーバーの起動
```bash
npm install
npm run dev
```

### プロダクションビルド
```bash
npm run build
```
ビルド完了後、`scripts/generate-service-worker.mjs` が自動実行され、オフラインキャッシュ用 Service Worker (`dist/sw.js`) が生成されます。

### ビルド成果物のプレビュー
```bash
npm run preview
```

### リント (Oxlint)
```bash
npm run lint
```

---

## デプロイ & オフライン利用

### GitHub Pages へのデプロイ
本プロジェクトは GitHub Pages にデプロイされています：  
👉 **公開 URL:** https://zuiken-code.github.io/ichosai_2026_trolley_DriverStation/

`main` ブランチへプッシュすると、`.github/workflows/deploy-pages.yml` により自動でビルドされ GitHub Pages へデプロイされます。  
※初回デプロイ時はリポジトリ設定の **Settings → Pages** で **Source** を **GitHub Actions** に設定してください。

### インストールとオフライン利用（デスクトップ / モバイル）
1. インターネット接続状態で公開された URL (GitHub Pages 等) に一度アクセスします。
2. Chrome や Edge などのアドレスバー、またはブラウザメニューから **「アプリをインストール」** を選択します。
3. ロボットが構築しているローカル Wi-Fi ネットワークに PC/端末を接続します。
4. インターネット回線がない環境でもアプリが単体で起動し、ロボットのローカル IP を指定して直接操作できます。

---

## ライセンス

メインリポジトリ [zuiken-code/ichosai_2026_trolley](https://github.com/zuiken-code/ichosai_2026_trolley) に準じます。

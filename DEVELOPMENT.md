# 開発・運用ガイド

遊び方やおすすめ設定は [README](README.md) をご覧ください。

フロントエンドは React + Vite、バックエンドは Python + FastAPI です。UI、API、得点計算をv2として再設計しており、旧API・旧ルームデータとの互換性はありません。

## ゲームと数理モデル

1. プレイヤーのお店と中立の公共施設からなる対称な初期盤面から開始。初期得点も正しく計算します。
2. 各ラウンドにKポイントを配布。1ポイントで辺の重みを±1できます。重み0の辺や自己ループもメニューから選択できます。
3. 手は端末に下書き保存し、最後にまとめて提出。取り消すとポイントが戻ります。使い切らずにパスしても構いません。余りは持ち越しません。
4. 提出後の変更は不可。全員が提出したら手を合算し、重みの下限0を**合算後に**適用します。AIも他人の未公開の手を参照しません。
5. 全ての重みに `epsilon = 0.01` を足し、各行を正規化：
   `P[i,j] = (w[i,j] + epsilon) / sum_k(w[i,k] + epsilon)`。
   全成分が正なので、定常分布は一意で、任意の初期分布から収束します。
6. `π P = π`, `sum(π)=1` を線形方程式で解きます。得点・AI・ブラウザの予測とシミュレーションは同じモデルです。有限回の反復を定常分布とみなしていません。
7. 最終ラウンドの定常分布で順位を決定。累積得点ではありません。中立点にも質量があるので、プレイヤーだけの合計は100%未満になります。同点は同順位です。

通常のゲームでは `alpha=1`。PageRankのジャンプは実験室の追加機能で、epsilonの平滑化とは別の操作です。レビュー画面の `+3` / `−2` は実際に適用された変化で、合算後に下限で調整された場合はその旨を表示します。

## ローカルで実行

Node.js 22.12以降、Python 3.10以降を用意してください。

```bash
python3 -m venv backend/venv
source backend/venv/bin/activate
pip install -r backend/requirements-dev.txt
uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```

別のターミナルで：

```bash
cd frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 5173
```

[http://127.0.0.1:5173/](http://127.0.0.1:5173/) を開きます。開発時のAPIは既定で `http://localhost:8000`。変更する場合は `frontend/.env.local` に `VITE_APP_API_URL` を設定します（`.env.example`参照）。`REACT_APP_*` は使用しません。

```bash
# リポジトリのルートから
python -m unittest discover -s backend/tests -v

# frontend ディレクトリから
npm test
npm run lint
npm run build
```

テストは以下を確認します：確率の保存、解析的な2状態解、固定点残差、異なる初期分布からの収束、PageRank、PythonとJavaScriptの共通ケースの一致、設定・手の検証、未公開手の保護、席の二重取得防止、再送の冪等性、同時提出、合算後の下限処理、終了判定、WebSocket配信。

2026-11-02の確認：Python 12件・JavaScript 16件のテスト、lint、production buildが成功。ブラウザでは1人プレイ5ラウンド、2人の別セッションでの同時反映、リロード時の下書き復元、PageRankと固定点操作、390px幅の表示を確認しました。日本語・英語切り替え、言語設定と下書きの再読み込み後の維持、入力した名前の保持もブラウザで確認しました。`npm audit --omit=dev` は0件です。開発用ESLint依存のminimatchに由来するmoderate 6件は、互換範囲で修正が提供されておらず残っています。

## 日本語・英語の表示

ゲーム上部の言語スイッチは全画面で使えます。初回はブラウザの言語から日本語・英語を選び、以後は保存された選択を優先します。翻訳は `frontend/src/i18n/en.js` にまとめ、日本語の原文をキーにしています。数値を含む文は `{0}` などのプレースホルダーで文全体を翻訳します。`LanguageProvider` は画面やゲームの状態を再作成せず、表示言語と文書の `lang` を更新します。

既定のノード名には `name_key` を付けて各端末で翻訳します。参加時に名前が入力された場合はこのキーを外し、ユーザーの名前を翻訳しません。ルーム名も作成者の入力を保持します。結果のJSONには表示用に翻訳したコピーではなく、サーバーから取得したデータを保存します。

プレイヤー向け説明は [日本語](README.md) と [英語](README.en.md) を対にして更新してください。翻訳キーの不足、プレースホルダー、既定名と独自名の扱いは `npm test` で確認できます。

## 状態と接続

- URLのハッシュでホーム・ルーム・実験室・ガイドを移動。戻る・進む・再読み込みに対応。
- 参加トークンと下書きをブラウザのlocalStorageに保存。再読み込みで同じ席に戻れます。複数の人が同じブラウザの同じプロファイルを共有すると同じ席になります。
- ルームの更新はWebSocket。切断時に再接続し、接続できない間だけ10秒間隔でHTTPを使って補完。復帰時は最新の盤面を取得。
- 起動時はサーバーの状態を表示し、隠しルーム `__warmup__` をバックグラウンドで1つだけ作成して再利用。
- 全員の提出をサーバーで原子的に反映。HTTPの再送で二重適用しません。進行中の手・参加トークンは公開スナップショットに含めません。
- 席のトークンは簡易的な参加管理です。アカウントや強いホスト管理を提供するサービスではありません。
- ルームはメモリ上に保存され、再起動すると消えます。終了画面のJSONエクスポートには、設定・盤面・得点・全ラウンドの公開済みの手を含め、トークンや未公開手は含めません。

## デプロイ

`render.yaml` を更新済み。フロントはViteの `dist` を配信し、ビルド時の `VITE_APP_API_URL` をバックエンドURLに設定します。必要に応じて `FRONTEND_URL` でAPIのCORS許可元を指定してください。

バックエンドは **1プロセス**で起動します。

```bash
uvicorn main:app --host 0.0.0.0 --port "$PORT" --workers 1
```

メモリにルームを保持するため、複数workers・複数インスタンスでの運用には共有ストレージと配信基盤の追加が必要です。ヘルスチェックは `/health`。Python依存からNetworkXとSciPyを外し、初期配置はブラウザで決定します。フロントはReact中心に整理し、未使用のMUI・Emotion・Tailwind依存を削除、画面ごとのコード分割を行っています。旧画像素材はリポジトリに保持しつつ配信対象から外し、約27MBあった配信ディレクトリは、英語の翻訳を含めても数百KBに縮小しています（非圧縮）。

既存のAWS補助スクリプトはこの変更で実行・検証していません。

### GitHub Pages + Cloudflare Workers (Durable Objects) 構成

コールドスタートなしで高速に動作させるため、`worker/` に Cloudflare Workers + Durable Objects（SQLite バックエンド・WebSocket Hibernation 対応）版バックエンドを用意しています。HTTP / WebSocket API の仕様は `backend/main.py` と同一です。

#### ローカルで Worker を動かす・テストする

```bash
cd worker
npm install
npm run dev
```

別ターミナルで `frontend` を起動すると、既定で `http://localhost:8787` に向ける場合は `frontend/.env.local` に `VITE_APP_API_URL=http://127.0.0.1:8787` を設定します。

```bash
# worker ディレクトリから
npm test              # ゲームロジック・数理モデル一致テスト
npm run test:integration  # wrangler dev + Durable Objects + WebSocket 統合テスト
```

#### 初回デプロイ手順（無料プラン）

1. **Cloudflare Workers へバックエンドをデプロイ**
   ```bash
   cd worker
   npx wrangler login
   npm run deploy
   ```
   出力された URL（例: `https://markov-game-api.<subdomain>.workers.dev`）を控えます。無料プランのまま `new_sqlite_classes` の Durable Objects と WebSocket Hibernation が利用できます。
2. **GitHub Pages を有効化**
   GitHub リポジトリの **Settings → Pages → Build and deployment → Source** で **GitHub Actions** を選択します。
3. **API URL を GitHub Variables に設定**
   **Settings → Secrets and variables → Actions → Variables** に `VITE_APP_API_URL` を作成し、手順 1 で控えた Workers の URL を設定します。`.github/workflows/deploy-pages.yml` が自動ビルド＆デプロイします。
4. **（任意）CORS の絞り込みと Worker の自動デプロイ**
   - `worker/wrangler.toml` の `FRONTEND_URL` を `https://<username>.github.io` に変更すると、GitHub Pages からのアクセスのみに許可元を限定できます。
   - GitHub Secrets に `CLOUDFLARE_API_TOKEN` を設定すると、`.github/workflows/deploy-worker.yml` により `worker/` の変更時に自動テスト＆デプロイが実行されます。

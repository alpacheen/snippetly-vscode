import * as vscode from "vscode";
import * as https from "https";
import * as http from "http";

interface SnippetlyConfig {
  apiUrl: string;
  apiKey: string;
  syncMode: "local" | "cloud" | "hybrid";
}

interface Snippet {
  id?: string;
  title: string;
  description: string;
  code: string;
  language: string;
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

class StorageService {
  constructor(private context: vscode.ExtensionContext) {}

  async saveLocally(snippet: Snippet): Promise<void> {
    const snippets = await this.getLocalSnippets();
    snippets.push({
      ...snippet,
      id: snippet.id || Date.now().toString(),
      createdAt: snippet.createdAt || new Date().toISOString(),
    });
    await this.context.globalState.update("snippets", snippets);
  }

  async getLocalSnippets(): Promise<Snippet[]> {
    return this.context.globalState.get<Snippet[]>("snippets", []);
  }

  async syncWithAPI(api: SnippetlyAPI): Promise<void> {
    const localSnippets = await this.getLocalSnippets();
    const unsyncedSnippets = localSnippets.filter((s) => !s.id);

    for (const snippet of unsyncedSnippets) {
      try {
        const saved = await api.saveSnippet(snippet);

        const index = localSnippets.indexOf(snippet);
        localSnippets[index] = saved.snippet;
      } catch (error) {
        console.error("Failed to sync snippet:", snippet.title, error);
      }
    }

    await this.context.globalState.update("snippets", localSnippets);
  }
}

class SnippetlyAPI {
  private config: SnippetlyConfig = {
    apiUrl: "https://snippetly.vercel.app/api/vscode",
    apiKey: "",
    syncMode: "hybrid",
  };

  constructor() {
    this.loadConfig();

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("snippetly")) {
        this.loadConfig();
      }
    });
  }

  private loadConfig() {
    const config = vscode.workspace.getConfiguration("snippetly");
    this.config = {
      apiUrl: config.get("apiUrl", "https://snippetly.vercel.app/api/vscode"),
      apiKey: config.get("apiKey", ""),
      syncMode: config.get("syncMode", "hybrid"),
    };
  }

  private async makeRequest(
    path: string,
    method: string = "GET",
    data?: any
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      // Make sure URL doesn't have double slashes
      const baseUrl = this.config.apiUrl.replace(/\/$/, "");
      const fullPath = path.startsWith("/") ? path : `/${path}`;
      const fullUrl = `${baseUrl}${fullPath}`;

      console.log(`Making request to: ${fullUrl}`);
      console.log(`API Key configured: ${this.config.apiKey ? "Yes" : "No"}`);

      const url = new URL(fullUrl);

      const options = {
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
        method: method,
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.config.apiKey,
        },
      };

      const protocol = url.protocol === "https:" ? https : http;
      const req = protocol.request(options, (res) => {
        let responseData = "";

        res.on("data", (chunk) => {
          responseData += chunk;
        });

        res.on("end", () => {
          console.log(`Response status: ${res.statusCode}`);
          console.log(`Response body: ${responseData}`);

          try {
            const json = responseData ? JSON.parse(responseData) : {};
            if (
              res.statusCode &&
              res.statusCode >= 200 &&
              res.statusCode < 300
            ) {
              resolve(json);
            } else {
              reject(
                new Error(
                  json.error ||
                    `Request failed: ${res.statusCode} - ${responseData}`
                )
              );
            }
          } catch (e) {
            reject(new Error(`Invalid JSON response: ${responseData}`));
          }
        });
      });

      req.on("error", (error) => {
        console.error("Request error:", error);
        reject(error);
      });

      if (data) {
        req.write(JSON.stringify(data));
      }

      req.end();
    });
  }

  async saveSnippet(snippet: any): Promise<any> {
    if (!this.config.apiKey) {
      throw new Error("Please configure your Snippetly API key in settings");
    }

    return this.makeRequest("/snippets", "POST", snippet);
  }

  async searchSnippets(query?: string): Promise<any> {
    if (!this.config.apiKey) {
      throw new Error("Please configure your Snippetly API key in settings");
    }

    const queryString = query ? `?q=${encodeURIComponent(query)}` : "";
    return this.makeRequest(`/snippets${queryString}`, "GET");
  }

  async testConnection(): Promise<boolean> {
    try {
      console.log("Testing connection to Snippetly...");
      console.log("API URL:", this.config.apiUrl);
      console.log("Has API Key:", !!this.config.apiKey);

      const result = await this.searchSnippets();
      console.log("Connection test successful");
      return true;
    } catch (error: any) {
      console.error("Connection test failed:", error.message);
      return false;
    }
  }
}

export function activate(context: vscode.ExtensionContext) {
  console.log("Snippetly extension is now active!");

  const api = new SnippetlyAPI();
  const storage = new StorageService(context); //

  let connectCommand = vscode.commands.registerCommand(
    "snippetly.connect",
    async () => {
      const apiKey = await vscode.window.showInputBox({
        prompt: "Enter your Snippetly API key",
        placeHolder: "snp_...",
        password: true,
        ignoreFocusOut: true,
      });

      if (!apiKey) {
        return;
      }

      // Save API key
      await vscode.workspace
        .getConfiguration("snippetly")
        .update("apiKey", apiKey, vscode.ConfigurationTarget.Global);

      const connected = await api.testConnection();

      if (connected) {
        vscode.window.showInformationMessage("✅ Connected to Snippetly!");
      } else {
        vscode.window.showErrorMessage(
          "Failed to connect. Please check your API key."
        );
      }
    }
  );

  // Update the saveCommand to include tags
let saveCommand = vscode.commands.registerCommand(
  "snippetly.saveSnippet",
  async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showErrorMessage("No code editor is open");
      return;
    }

    const selection = editor.selection;
    const selectedText = editor.document.getText(selection);

    if (!selectedText) {
      vscode.window.showErrorMessage("Please select some code first");
      return;
    }

    const title = await vscode.window.showInputBox({
      prompt: "Snippet title",
      placeHolder: "e.g., Binary Search Algorithm",
      validateInput: (value) => {
        return value.trim() ? null : "Title is required";
      }
    });

    if (!title) return;

    const description = await vscode.window.showInputBox({
      prompt: "Description (optional)",
      placeHolder: "What does this code do?",
    });

    // Add tags input
    const tagsInput = await vscode.window.showInputBox({
      prompt: "Tags (comma-separated, optional)",
      placeHolder: "e.g., algorithm, search, optimization, binary-tree",
    });

    const tags = tagsInput 
      ? tagsInput.split(",").map(tag => tag.trim()).filter(Boolean)
      : [];

    // Auto-detect some tags based on code content
    const autoTags: string[] = [];
    const codeLower = selectedText.toLowerCase();
    
    if (codeLower.includes("async") || codeLower.includes("await")) {
      autoTags.push("async");
    }
    if (codeLower.includes("react")) {
      autoTags.push("react");
    }
    if (codeLower.includes("function") || codeLower.includes("=>")) {
      autoTags.push("function");
    }
    if (codeLower.includes("class")) {
      autoTags.push("class");
    }
    if (codeLower.includes("for") || codeLower.includes("while")) {
      autoTags.push("loop");
    }

    const allTags = [...new Set([...tags, ...autoTags])];

    const snippet = {
      title,
      description: description || "",
      code: selectedText,
      language: editor.document.languageId,
      tags: allTags,
    };

    // Rest of save logic...
    const config = vscode.workspace.getConfiguration("snippetly");
    const syncMode = config.get<string>("syncMode", "hybrid");

    try {
      if (syncMode === "cloud" || syncMode === "hybrid") {
        const result = await api.saveSnippet(snippet);
        
        // Show success with stats
        const savedSnippet = result.snippet;
        vscode.window.showInformationMessage(
          `✅ Saved "${title}" to Snippetly! (${selectedText.length} chars, ${allTags.length} tags)`
        );
        
        if (syncMode === "hybrid") {
          await storage.saveLocally({ ...snippet, id: savedSnippet.id });
        }
      } else {
        await storage.saveLocally(snippet);
        vscode.window.showInformationMessage(`✅ Saved locally: ${title}`);
      }

      // Show option to view on web
      const viewOnWeb = await vscode.window.showInformationMessage(
        "Snippet saved successfully!",
        "View on Web",
        "Copy Link"
      );

      const savedSnippet = result.snippet; // Define result here
      if (viewOnWeb === "View on Web" && savedSnippet?.id) {
        vscode.env.openExternal(
          vscode.Uri.parse(`http://localhost:3000/snippets/${result.snippet.id}`)
        );
      } else if (viewOnWeb === "Copy Link" && result?.snippet?.id) {
        const link = `http://localhost:3000/snippets/${result.snippet.id}`;
        await vscode.env.clipboard.writeText(link);
        vscode.window.showInformationMessage("Link copied to clipboard!");
      }
    } catch (error: any) {
      await storage.saveLocally(snippet);
      vscode.window.showWarningMessage(
        `Saved locally (cloud sync failed): ${error.message}`
      );
    }
  }
);

  // Command: Search snippets
let searchCommand = vscode.commands.registerCommand(
  "snippetly.searchSnippets",
  async () => {
    try {
      const config = vscode.workspace.getConfiguration("snippetly");
      const syncMode = config.get<string>("syncMode", "hybrid");
      
      let snippets: Snippet[] = [];

      if (syncMode === "cloud" || syncMode === "hybrid") {
        const searchQuery = await vscode.window.showInputBox({
          prompt: "Search snippets (leave empty to show all)",
          placeHolder: "e.g., binary search, react hook, python",
        });

        const result = await api.searchSnippets(searchQuery);
        snippets = result.snippets || [];
      } else {
        snippets = await storage.getLocalSnippets();
      }

      if (snippets.length === 0) {
        vscode.window.showInformationMessage("No snippets found. Create one with Cmd+Shift+S!");
        return;
      }

      // Enhanced QuickPick with preview
      const items = snippets.map((s) => ({
        label: `$(code) ${s.title}`,
        description: `${s.language} • ${s.tags?.join(", ") || "no tags"}`,
        detail: s.description || "No description",
        snippet: s,
      }));

      const selected = await vscode.window.showQuickPick(items, {
        placeHolder: "Choose a snippet to insert (↑↓ to preview, Enter to insert)",
        matchOnDescription: true,
        matchOnDetail: true,
        onDidSelectItem: (item: any) => {
          // Show preview in output channel
          const outputChannel = vscode.window.createOutputChannel("Snippetly Preview");
          outputChannel.clear();
          outputChannel.appendLine(`📝 ${item.snippet.title}`);
          outputChannel.appendLine(`📦 Language: ${item.snippet.language}`);
          outputChannel.appendLine(`🏷️  Tags: ${item.snippet.tags?.join(", ") || "none"}`);
          outputChannel.appendLine("\n" + "=".repeat(50) + "\n");
          outputChannel.appendLine(item.snippet.code);
          outputChannel.show(true);
        }
      });

      if (!selected) return;

      // Options for insertion
      const action = await vscode.window.showQuickPick([
        { label: "$(insert) Insert at cursor", value: "insert" },
        { label: "$(new-file) Open in new file", value: "newfile" },
        { label: "$(clippy) Copy to clipboard", value: "copy" },
      ], {
        placeHolder: "What would you like to do with this snippet?"
      });

      if (!action) return;

      switch (action.value) {
        case "insert":
          const editor = vscode.window.activeTextEditor;
          if (editor) {
            editor.edit((editBuilder) => {
              editBuilder.insert(editor.selection.active, selected.snippet.code);
            });
            vscode.window.showInformationMessage(`✨ Inserted: ${selected.snippet.title}`);
          }
          break;
        
        case "newfile":
          const doc = await vscode.workspace.openTextDocument({
            content: selected.snippet.code,
            language: selected.snippet.language.toLowerCase(),
          });
          await vscode.window.showTextDocument(doc);
          break;
        
        case "copy":
          await vscode.env.clipboard.writeText(selected.snippet.code);
          vscode.window.showInformationMessage(`📋 Copied: ${selected.snippet.title}`);
          break;
      }
    } catch (error: any) {
      vscode.window.showErrorMessage(`Failed to search snippets: ${error.message}`);
    }
  }
);

  // Add status bar item showing connection status
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );

  const updateStatusBar = async () => {
    const config = vscode.workspace.getConfiguration("snippetly");
    const apiKey = config.get<string>("apiKey");
    const syncMode = config.get<string>("syncMode", "hybrid");

    if (apiKey && syncMode !== "local") {
      const connected = await api.testConnection();
      statusBarItem.text = connected
        ? "$(cloud) Snippetly Connected"
        : "$(cloud-off) Snippetly Disconnected";
      statusBarItem.tooltip = connected
        ? "Connected to Snippetly Cloud"
        : "Click to reconnect";
      statusBarItem.command = connected ? undefined : "snippetly.connect";
    } else {
      statusBarItem.text = "$(database) Snippetly Local";
      statusBarItem.tooltip = "Click to connect to cloud";
      statusBarItem.command = "snippetly.connect";
    }

    statusBarItem.show();
  };

  updateStatusBar();

  vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration("snippetly")) {
      updateStatusBar();
    }
  });

  context.subscriptions.push(
    connectCommand,
    saveCommand,
    searchCommand,
    statusBarItem
  );
}

export function deactivate() {
  console.log("Snippetly extension deactivated");
}

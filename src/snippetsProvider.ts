import * as vscode from 'vscode';

export class SnippetsProvider implements vscode.TreeDataProvider<SnippetItem> {
  private _onDidChangeTreeData: vscode.EventEmitter<SnippetItem | undefined | null | void> = new vscode.EventEmitter<SnippetItem | undefined | null | void>();
  readonly onDidChangeTreeData: vscode.Event<SnippetItem | undefined | null | void> = this._onDidChangeTreeData.event;

  constructor(private snippets: any[]) {}

  refresh(snippets: any[]): void {
    this.snippets = snippets;
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: SnippetItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: SnippetItem): Thenable<SnippetItem[]> {
    if (!element) {
      // Root level - show all snippets
      return Promise.resolve(
        this.snippets.map(snippet => new SnippetItem(
          snippet.title,
          snippet.language,
          snippet.description,
          snippet.id,
          vscode.TreeItemCollapsibleState.None
        ))
      );
    }
    return Promise.resolve([]);
  }
}

export class SnippetItem extends vscode.TreeItem {
  constructor(
    public readonly label: string,
    private language: string,
    private description: string,
    public readonly snippetId: string,
    public readonly collapsibleState: vscode.TreeItemCollapsibleState
  ) {
    super(label, collapsibleState);
    this.tooltip = `${this.label} - ${this.description}`;
    this.description = this.language;
    this.contextValue = 'snippet';
    this.iconPath = new vscode.ThemeIcon('code');
  }
}
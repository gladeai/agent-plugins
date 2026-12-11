import ts from 'typescript'

/** Read module specifiers from syntax, excluding comments and ordinary strings. */
export function importSpecifiers(source: string, filename: string): string[] {
  const file = ts.createSourceFile(
    filename,
    source,
    ts.ScriptTarget.Latest,
    true,
  )
  const specifiers: string[] = []
  function visit(node: ts.Node): void {
    let specifier: ts.Node | undefined
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      specifier = node.moduleSpecifier
    else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    )
      specifier = node.moduleReference.expression
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      specifier = node.argument.literal
    else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    )
      specifier = node.arguments[0]
    if (specifier && ts.isStringLiteral(specifier))
      specifiers.push(specifier.text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return specifiers
}

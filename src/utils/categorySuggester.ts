import type { Category, CategoryKind } from '../types/finance';

const KEYWORD_MAP: Array<{ kind: CategoryKind; category: string; keywords: string[] }> = [
  // Despesas
  {
    kind: 'expense',
    category: 'Alimentação',
    keywords: [
      'padaria', 'mercado', 'supermercado', 'acougue', 'açougue', 'hortifruti', 'feira',
      'restaurante', 'almoco', 'almoço', 'jantar', 'lanche', 'cafe', 'café', 'ifood',
      'rappi', 'pizza', 'hamburguer', 'hambúrguer', 'pao', 'pão', 'marmita', 'sorvete',
    ],
  },
  {
    kind: 'expense',
    category: 'Moradia',
    keywords: [
      'aluguel', 'condominio', 'condomínio', 'iptu', 'reforma', 'manutencao', 'manutenção',
      'casa', 'apartamento', 'mobiliario', 'moveis', 'móveis', 'portaria',
    ],
  },
  {
    kind: 'expense',
    category: 'Financiamento (Transporte)',
    keywords: [
      'financiamento', 'parcela carro', 'parcela moto', 'parcela veiculo', 'parcela veículo',
      'consorcio', 'consórcio', 'prestacao carro', 'prestação carro', 'bv financeira',
      'santander financiamentos', 'itau veiculos', 'itaú veículos', 'leasing',
    ],
  },
  {
    kind: 'expense',
    category: 'Combustível',
    keywords: [
      'combustivel', 'combustível', 'gasolina', 'etanol', 'alcool', 'álcool', 'diesel',
      'gnv', 'abastecimento', 'posto', 'shell', 'ipiranga', 'petrobras', 'br mania',
    ],
  },
  {
    kind: 'expense',
    category: 'Manutenção (Veículo)',
    keywords: [
      'oficina', 'mecanico', 'mecânico', 'mecanica', 'mecânica', 'revisao', 'revisão',
      'pneu', 'pneus', 'peca', 'peça', 'pecas', 'peças', 'reparo', 'troca de oleo',
      'troca de óleo', 'oleo motor', 'óleo motor', 'alinhamento', 'balanceamento',
      'freio', 'pastilha', 'bateria carro', 'funilaria', 'borracharia', 'autopeças', 'autopecas',
    ],
  },
  {
    kind: 'expense',
    category: 'Transporte',
    keywords: [
      'uber', '99', 'taxi', 'táxi', 'onibus', 'ônibus', 'metro', 'metrô', 'passagem',
      'estacionamento', 'pedagio', 'pedágio', 'ipva', 'licenciamento', 'seguro auto',
    ],
  },
  {
    kind: 'expense',
    category: 'Contas Básicas',
    keywords: [
      'luz', 'energia', 'eletrica', 'elétrica', 'agua', 'água', 'saneamento', 'internet',
      'wifi', 'telefone', 'celular', 'plano', 'claro', 'vivo', 'tim', 'oi', 'gas', 'gás',
    ],
  },
  {
    kind: 'expense',
    category: 'Saúde',
    keywords: [
      'farmacia', 'farmácia', 'remedio', 'remédio', 'medicamento', 'medico', 'médico',
      'consulta', 'exame', 'dentista', 'hospital', 'clinica', 'clínica', 'unimed',
      'plano de saude', 'plano de saúde', 'psicologo', 'psicólogo', 'academia',
    ],
  },
  {
    kind: 'expense',
    category: 'Educação',
    keywords: [
      'escola', 'faculdade', 'universidade', 'curso', 'mensalidade', 'livro', 'apostila',
      'material escolar', 'ingles', 'inglês', 'pos', 'pós', 'treinamento',
    ],
  },
  {
    kind: 'expense',
    category: 'Assinaturas',
    keywords: [
      'netflix', 'spotify', 'amazon', 'prime', 'disney', 'youtube', 'icloud', 'google',
      'assinatura', 'streaming', 'chatgpt', 'hbo', 'max', 'globoplay',
    ],
  },
  {
    kind: 'expense',
    category: 'Lazer',
    keywords: [
      'cinema', 'teatro', 'show', 'viagem', 'hotel', 'pousada', 'bar', 'cerveja',
      'festa', 'ingresso', 'parque', 'lazer', 'passeio', 'jogo', 'game',
    ],
  },
  {
    kind: 'expense',
    category: 'Compras',
    keywords: [
      'roupa', 'tenis', 'tênis', 'calcado', 'calçado', 'sapato', 'loja', 'shopping',
      'eletronico', 'eletrônico', 'celular', 'presente', 'shopee', 'mercado livre', 'shein',
    ],
  },
  // Receitas
  {
    kind: 'income',
    category: 'Salário',
    keywords: [
      'salario', 'salário', 'pagamento', 'holerite', 'folha', 'adiantamento', '13',
      'decimo', 'décimo', 'ferias', 'férias', 'prolabore', 'pró-labore',
    ],
  },
  {
    kind: 'income',
    category: 'Freelance',
    keywords: [
      'freela', 'freelance', 'projeto', 'servico', 'serviço', 'consultoria', 'bico',
      'comissao', 'comissão', 'honorario', 'honorário',
    ],
  },
  {
    kind: 'income',
    category: 'Rendimentos',
    keywords: [
      'rendimento', 'dividendo', 'juros', 'cdb', 'tesouro', 'fii', 'acao', 'ação',
      'investimento', 'poupanca', 'poupança', 'cashback',
    ],
  },
  {
    kind: 'income',
    category: 'Reembolso',
    keywords: ['reembolso', 'estorno', 'devolucao', 'devolução', 'ressarcimento'],
  },
  {
    kind: 'income',
    category: 'Vendas',
    keywords: ['venda', 'vendi', 'olx', 'enjoei', 'pix cliente'],
  },
];

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function suggestCategoryFromDescription(
  description: string,
  kind: CategoryKind,
  categories: Category[],
): Category | undefined {
  const kindCats = categories.filter((c) => c.kind === kind);
  if (kindCats.length === 0) return undefined;

  const normalizedDesc = normalizeText(description);
  if (!normalizedDesc) return kindCats[0];

  // First check direct category name match
  const directMatch = kindCats.find((c) => normalizedDesc.includes(normalizeText(c.name)));
  if (directMatch) return directMatch;

  // Then check keyword dictionary
  for (const rule of KEYWORD_MAP) {
    if (rule.kind !== kind) continue;
    const matched = rule.keywords.some((kw) => normalizedDesc.includes(normalizeText(kw)));
    if (matched) {
      const targetCat = kindCats.find((c) => normalizeText(c.name) === normalizeText(rule.category));
      if (targetCat) return targetCat;
    }
  }

  // Fallback to "Outros Gastos" / "Outras Receitas" or first category
  return (
    kindCats.find((c) => normalizeText(c.name).includes('outro')) ||
    kindCats[0]
  );
}

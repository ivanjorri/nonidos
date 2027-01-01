// Full NeverSink filter parser and exception engine for Ñonidos.
// The unmodified source is always preserved verbatim. Visibility exceptions
// are additive rules inserted before the source filter; they never rebuild it.
(function (global) {
  'use strict';

  // Match FilterBlade's 300 for assignments, leaving imported rules untouched.
  const customAlert = meta => `\tCustomAlertSound "sounds/${meta.zipName}" 300`;

  function parseQuotedValues(line) {
    const values = [];
    for (const match of String(line).matchAll(/"((?:\\.|[^"\\])*)"/g)) {
      values.push(match[1].replace(/\\([\\"])/g, '$1'));
    }
    return values;
  }

  function parseSectionMarker(line) {
    const match = /^\s*#\s*(\[\[|\[)(\d+)\]\]?\s*(.*?)\s*$/.exec(line);
    if (!match) return null;
    return {
      level: match[1] === '[[' ? 'parent' : 'child',
      id: match[2],
      title: (match[3] || '').trim() || `Sección ${match[2]}`
    };
  }

  function unique(values) {
    return [...new Set(values.filter(value => value !== null && value !== undefined && value !== ''))];
  }

  function parseWaypointMarker(line) {
    const match = /^\s*#\s*!!\s*Waypoint\s+([^:]+)\s*:\s*\"([^\"]*)\"\s*:\s*\"([^\"]*)\"/i.exec(line);
    return match ? { id: match[1].trim(), title: match[2].trim(), category: match[3].trim() } : null;
  }

  function friendlyTypeLabel(typeTag, waypoint) {
    const parts = String(typeTag || '').split('->').filter(Boolean);
    const labels = {
      currency: 'Currency', currencies: 'Currency', gold: 'Oro',
      sockets: 'Socketables', socketables: 'Socketables', general: 'General',
      runes: 'Runas', soulcores: 'Soul Cores', soul_cores: 'Soul Cores',
      gems: 'Gemas', uncut: 'Sin tallar', skill: 'Habilidad', support: 'Asistencia',
      uniques: 'Únicos', unique: 'Únicos', jewels: 'Joyas', relics: 'Reliquias',
      waystones: 'Waystones', exoticbases: 'Bases exóticas', bases: 'Bases',
      normalcraft: 'Bases normales', rarecraft: 'Bases raras', exotic: 'Objetos exóticos',
      exceptional: 'Excepcionales', questlikeexception: 'Objetos de misión', artifact: 'Artefactos',
      fragments: 'Fragmentos', splinter: 'Fragmentos', splinters: 'Fragmentos', tablets: 'Tablets',
      essence: 'Esencias', essences: 'Esencias', omen: 'Augurios', omens: 'Augurios',
      catalyst: 'Catalizadores', catalysts: 'Catalizadores', flasks: 'Frascos', charms: 'Charms',
      incubators: 'Incubadoras', distilled: 'Emociones destiladas', emotions: 'Emociones destiladas', misc: 'Otros',
      leveling: 'Progresión', rare: 'Raros', normalmagic: 'Normales y mágicos', weapons: 'Armas',
      armor: 'Armaduras', armour: 'Armaduras', shields: 'Escudos', maps: 'Mapas',
      maplike: 'Objetos de mapas', special: 'Especiales', exceptions: 'Excepciones',
      lineage: 'Linaje', generic: 'Generales', verisium: 'Verisium', xenotiering: 'Objetos de liga', legacytemp: 'Objetos desconocidos de liga',
      questlike: 'Objetos de misión', salvagable: 'Objetos recuperables',
      // Etiquetas internas de NeverSink (solo cambian el nombre mostrado, nunca el filtro).
      ut: 'Equipo con tier de mods', rr: 'Raros endgame', chancing: 'Chancing', exoticmods: 'Mods exóticos',
      decorators: 'Decoradores', decorator: 'Decorador', endgame: 'Endgame', hidelayer: 'Capa de ocultación',
      anyremaining: 'Resto de objetos', alwaysshow: 'Mostrar siempre', specialcurrency: 'Currency especial',
      miscmapitemsextra: 'Llaves de pruebas', magic: 'Mágicos', economy: 'Economía', jewellery: 'Joyería',
      jewelleryeg: 'Joyería endgame', rareeg: 'Raros endgame', state: 'Estado', universal: 'Universal',
      remaining: 'Resto', life: 'Vida', mana: 'Maná', wombgifts: 'Wombgifts'
    };
    const mapped = parts.map(part => labels[part.toLowerCase()] || part.replace(/[_-]+/g, ' ').replace(/\b\w/g, char => char.toUpperCase()));
    if (mapped.length) return mapped.join(' · ');
    if (waypoint?.title) return waypoint.title.replace(/^Tierlist\s*-\s*/i, '').replace(/\s*-\s*/g, ' · ');
    return 'Otros';
  }

  function describeGenericSelector(rule) {
    const basePatterns = rule.baseTypeSelectorLines
      .filter(line => !/^\s*BaseType\s*==/i.test(line))
      .flatMap(parseQuotedValues);
    const parts = [];
    if (basePatterns.length) parts.push(`BaseType: ${basePatterns.join(', ')}`);
    if (rule.classes?.length) parts.push(`Clase: ${rule.classes.join(', ')}`);
    if (rule.rarities?.length) parts.push(`Rareza: ${rule.rarities.join(', ')}`);
    const selectorLineSet = new Set([
      ...rule.baseTypeSelectorLines, ...rule.classSelectorLines, ...rule.raritySelectorLines
    ]);
    const otherConditions = rule.ruleLines.slice(1).filter(line =>
      !selectorLineSet.has(line) && !/^\s*Continue\b/i.test(line) && !isDisplayLine(line)
    ).map(line => line.trim());
    if (otherConditions.length) parts.push(...otherConditions.slice(0, 2));
    return parts.join(' · ') || `Regla genérica ${rule.index + 1}`;
  }

  function sortTierEntries(tiers) {
    const economic = ['s', 'a', 'b', 'c', 'd', 'e'];
    const keys = tiers.map(tier => tier.key);
    if (!keys.length || !keys.every(key => economic.includes(key) || key === 'untiered')) return tiers;
    return [...tiers].sort((a, b) => {
      const aIndex = economic.indexOf(a.key); const bIndex = economic.indexOf(b.key);
      if (aIndex < 0) return 1;
      if (bIndex < 0) return -1;
      return aIndex - bIndex;
    });
  }

  function parseRuleVisual(ruleLines) {
    const values = {};
    for (const line of ruleLines.slice(1)) {
      const match = /^\s*(SetFontSize|SetTextColor|SetBorderColor|SetBackgroundColor|PlayAlertSound(?:Positional)?|CustomAlertSound(?:Optional)?|PlayEffect|MinimapIcon)\b\s*(.*)$/i.exec(line);
      if (!match) continue;
      const key = match[1].toLowerCase();
      const rest = match[2].trim();
      if (key === 'setfontsize') values.fontSize = Number.parseInt(rest, 10) || null;
      else if (key === 'settextcolor') values.textColor = rest.split(/\s+/).slice(0, 4).map(Number);
      else if (key === 'setbordercolor') values.borderColor = rest.split(/\s+/).slice(0, 4).map(Number);
      else if (key === 'setbackgroundcolor') values.backgroundColor = rest.split(/\s+/).slice(0, 4).map(Number);
      else if (key.startsWith('playalertsound')) values.alertSound = rest;
      else if (key.startsWith('customalertsound')) values.customAlertSound = rest;
      else if (key === 'playeffect') {
        values.effect = rest.split(/\s+/)[0] || '';
        values.effectTemporary = /\bTemp\b/i.test(rest);
      }
      else if (key === 'minimapicon') values.minimapIcon = rest;
    }
    return values;
  }

  function selectorSignature(baseType, classLines, rarityLines) {
    return JSON.stringify([baseType, [...classLines].sort(), [...rarityLines].sort()]);
  }

  function parseFilterModel(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('El filtro está vacío.');
    const cleanText = text.replace(/^\uFEFF/, '');
    const lines = cleanText.split(/\r?\n/);
    const ruleStarts = [];
    let activeParent = null;
    let activeChild = null;
    let activeWaypoint = null;

    for (let index = 0; index < lines.length; index++) {
      const marker = parseSectionMarker(lines[index]);
      if (marker) {
        // A waypoint belongs to the section in which it appears; never let a
        // previous child's waypoint leak into the next subsection.
        activeWaypoint = null;
        if (marker.level === 'parent') {
          activeParent = marker;
          activeChild = null;
        } else {
          activeChild = marker;
        }
      }
      const waypoint = parseWaypointMarker(lines[index]);
      if (waypoint) activeWaypoint = waypoint;
      const trimmed = lines[index].trim();
      if (/^(Show|Hide)\b/i.test(trimmed)) {
        ruleStarts.push({
          index,
          parent: activeParent ? { ...activeParent } : { id: '0000', title: 'Reglas generales' },
          child: activeChild ? { ...activeChild } : null,
          waypoint: activeWaypoint ? { ...activeWaypoint } : null
        });
      }
    }

    const groups = new Map();
    const items = new Map();
    const rules = [];

    function ensureGroup(id, title, parentId, depth) {
      if (!groups.has(id)) groups.set(id, {
        id, title, parentId: parentId || null, depth,
        ruleIndices: [], items: new Set(), classNames: new Set(), genericDescriptors: new Set(),
        showRules: 0, hideRules: 0, genericRuleCount: 0
      });
      return groups.get(id);
    }

    for (let position = 0; position < ruleStarts.length; position++) {
      const entry = ruleStarts[position];
      const start = entry.index;
      const end = position + 1 < ruleStarts.length ? ruleStarts[position + 1].index : lines.length;
      const sourceLines = lines.slice(start, end);
      // A filter rule ends at the next active Show/Hide. Comments are never
      // executable conditions, but the action header (including tier tags) stays.
      const ruleLines = sourceLines.filter((line, lineIndex) => {
        if (lineIndex === 0) return true;
        const trimmed = line.trim();
        return trimmed.length > 0 && !trimmed.startsWith('#');
      });
      const header = lines[start].trim();
      const action = /^(Show|Hide)\b/i.exec(header)?.[1] || 'Show';
      const activeLines = ruleLines.slice(1);
      const baseTypeSelectorLines = activeLines.filter(line => /^\s*BaseType\b/i.test(line));
      const baseTypeLines = baseTypeSelectorLines.filter(line => /^\s*BaseType\s*==(?=\s|")/i.test(line));
      const baseTypes = unique(baseTypeLines.flatMap(parseQuotedValues));
      const classSelectorLines = activeLines.filter(line => /^\s*Class\b/i.test(line));
      const classes = unique(classSelectorLines.flatMap(parseQuotedValues));
      const raritySelectorLines = activeLines.filter(line => /^\s*Rarity\b/i.test(line));
      const rarityConditions = unique(raritySelectorLines.map(line => line.trim()));
      const genericDescriptors = unique(activeLines
        .filter(line => /^\s*(Class|Rarity|BaseType)\b/i.test(line))
        .map(line => line.trim())
        .filter(line => !/^BaseType\s*==/i.test(line)));
      const rarities = unique(raritySelectorLines.flatMap(line => {
        const expression = line.trim().replace(/^Rarity\s*/i, '').replace(/^(?:==|<=|>=|<|>)\s*/, '');
        return expression.replace(/"/g, '').split(/\s+/).filter(value => value && !['==', '<=', '>=', '<', '>'].includes(value));
      }));
      const tier = (header.match(/\$tier->([a-z0-9_-]+)/i) || [])[1] || null;
      const typeTags = [...header.matchAll(/\$type->([a-z0-9_]+(?:-[a-z0-9_]+)*(?:->[a-z0-9_]+(?:-[a-z0-9_]+)*)*)/gi)].map(match => match[1]);
      const parentId = `family-${entry.parent.id}`;
      const parentGroup = ensureGroup(parentId, entry.parent.title, null, 0);
      const childId = entry.child ? `subfamily-${entry.parent.id}-${entry.child.id}` : null;
      const childGroup = entry.child ? ensureGroup(childId, entry.child.title, parentId, 1) : null;
      const groupIds = childId ? [parentId, childId] : [parentId];
      const rule = {
        index: rules.length, start, end, action, header, ruleLines,
        baseTypeSelectorLines, baseTypeLines, baseTypes,
        classSelectorLines, classes, raritySelectorLines, rarityConditions, rarities,
        tier, typeTags, waypoint: entry.waypoint, visual: parseRuleVisual(ruleLines), parentId, childId, groupIds, genericDescriptors,
        hasBaseType: baseTypes.length > 0,
        generic: baseTypes.length === 0 && (classes.length > 0 || activeLines.some(line => /^\s*(Rarity|ItemLevel|AreaLevel|WaystoneTier|Quality)\b/i.test(line)))
      };
      rules.push(rule);

      for (const group of [parentGroup, childGroup].filter(Boolean)) {
        group.ruleIndices.push(rule.index);
        if (action.toLowerCase() === 'show') group.showRules++;
        else group.hideRules++;
        if (!baseTypes.length) group.genericRuleCount++;
        classes.forEach(value => group.classNames.add(value));
        if (!baseTypes.length) genericDescriptors.forEach(value => group.genericDescriptors.add(value));
      }

      for (const name of baseTypes) {
        if (!name || name.length > 180) continue;
        if (!items.has(name)) items.set(name, {
          name, ruleIndices: [], groupIds: new Set(), classes: new Set(),
          rarities: new Set(), rarityConditions: new Set(), tiers: new Set(),
          originalActions: new Set(), occurrences: 0, selectorVariants: new Map()
        });
        const item = items.get(name);
        item.ruleIndices.push(rule.index);
        groupIds.forEach(id => item.groupIds.add(id));
        classes.forEach(value => item.classes.add(value));
        rarities.forEach(value => item.rarities.add(value));
        rarityConditions.forEach(value => item.rarityConditions.add(value));
        if (tier) item.tiers.add(tier);
        item.originalActions.add(action.toLowerCase());
        item.occurrences++;
        groupIds.forEach(id => groups.get(id)?.items.add(name));

        const variantKey = selectorSignature(name, classSelectorLines.map(line => line.trim()), raritySelectorLines.map(line => line.trim()));
        if (!item.selectorVariants.has(variantKey)) item.selectorVariants.set(variantKey, {
          key: variantKey, baseType: name,
          classLines: unique(classSelectorLines.map(line => line.trim())),
          rarityLines: unique(raritySelectorLines.map(line => line.trim())),
          ruleIndices: [], classes: [...classes], rarities: [...rarities]
        });
        item.selectorVariants.get(variantKey).ruleIndices.push(rule.index);
      }
    }

    const groupList = [...groups.values()]
      .filter(group => group.ruleIndices.length)
      .map(group => ({
        ...group,
        items: [...group.items].sort((a, b) => a.localeCompare(b, 'en')),
        classNames: [...group.classNames].sort((a, b) => a.localeCompare(b, 'en')),
        genericDescriptors: [...group.genericDescriptors].sort((a, b) => a.localeCompare(b, 'en'))
      }))
      .sort((a, b) => a.depth - b.depth || a.title.localeCompare(b.title, 'es'));

    const itemList = [...items.values()].map(item => ({
      ...item,
      ruleIndices: unique(item.ruleIndices),
      groupIds: [...item.groupIds],
      classes: [...item.classes].sort((a, b) => a.localeCompare(b, 'en')),
      rarities: [...item.rarities].sort((a, b) => a.localeCompare(b, 'en')),
      rarityConditions: [...item.rarityConditions],
      tiers: [...item.tiers],
      originalActions: [...item.originalActions],
      selectorVariants: [...item.selectorVariants.values()].map(variant => ({
        ...variant,
        ruleIndices: unique(variant.ruleIndices)
      }))
    })).sort((a, b) => a.name.localeCompare(b.name, 'en'));

    // Build visual tierlists from NeverSink's own $type/$tier annotations.
    // The catalog is data-driven: no hard-coded item names or value assignments.
    // Untagged FilterBlade exceptions precede the regular tiers. Preserve their order and original headers.
    for(const r of rules){
      if(r.typeTags.length||!r.baseTypes.length)continue;
      const conditional=lines.slice(Math.max(0,r.start-3),r.start).some(l=>/^\s*#\s*FilterBlade: Conditional Entry/i.test(l));
      const next=conditional&&rules.slice(r.index+1).find(x=>x.typeTags.length);
      const related=next&&next.parentId===r.parentId&&next.waypoint?.id===r.waypoint?.id;
      r.typeTags=related?[next.typeTags[0]]:['imported'];
      r.tier=r.tier||'fb_'+(r.start+1);
    }
    const tierListMap = new Map();
    for (const rule of rules) {
      if (!rule.typeTags.length) continue;
      const tierKey = rule.tier || 'untiered';
      for (const typeTag of rule.typeTags) {
        const listKey = typeTag.toLowerCase();
        if (!tierListMap.has(listKey)) {
          tierListMap.set(listKey, {
            key: listKey, typeTag, label: friendlyTypeLabel(typeTag, rule.waypoint),
            waypoint: rule.waypoint || null, tiers: new Map(), items: new Map(), selectors: new Map(),
            ruleIndices: [], categoryLabel: rule.waypoint?.category || '', genericRuleCount: 0, genericRuleDescriptors: new Set(), classNames: new Set()
          });
        }
        const list = tierListMap.get(listKey);
        list.ruleIndices.push(rule.index);
        if (!list.waypoint && rule.waypoint) list.waypoint = rule.waypoint;
        if (!list.tiers.has(tierKey)) {
          list.tiers.set(tierKey, {
            key: tierKey, label: tierKey === 'untiered' ? 'Sin tier' : tierKey.toUpperCase(),
            action: rule.action, ruleIndices: [], items: new Set(), visual: rule.visual || {}, genericRuleCount: 0, genericRuleDescriptors: new Set(), classNames: new Set()
          });
        }
        const tier = list.tiers.get(tierKey);
        if (!rule.baseTypes.length) {
          tier.genericRuleCount++;
          rule.genericDescriptors.forEach(value => tier.genericRuleDescriptors.add(value));
          rule.classes.forEach(value => { tier.classNames.add(value); list.classNames.add(value); });
          rule.genericDescriptors.forEach(value => list.genericRuleDescriptors.add(value));
          list.genericRuleCount++;
        } else {
          rule.classes.forEach(value => list.classNames.add(value));
        }
        tier.ruleIndices.push(rule.index);
        if (!tier.visual || !Object.keys(tier.visual).length) tier.visual = rule.visual || {};
        for (const name of rule.baseTypes) {
          tier.items.add(name);
          if (!list.items.has(name)) list.items.set(name, { name, ruleIndices: [], tiers: new Set(), actions: new Set(), classes: new Set(), rarities: new Set() });
          const item = list.items.get(name);
          item.ruleIndices.push(rule.index);
          item.tiers.add(tierKey);
          item.actions.add(rule.action.toLowerCase());
          if (!item.visual || !Object.keys(item.visual).length) item.visual = rule.visual || {};
          rule.classes.forEach(value => item.classes.add(value));
          rule.rarities.forEach(value => item.rarities.add(value));
        }
        // A non-equality BaseType selector, Class or Rarity selector represents
        // a whole set of game objects. Keep it as an editable group card rather
        // than pretending it is a single named item.
        const hasGenericSelector = !rule.baseTypes.length &&
          (rule.baseTypeSelectorLines.length > 0 || rule.classSelectorLines.length > 0 || rule.raritySelectorLines.length > 0);
        if (hasGenericSelector) {
          const selectorKey = `@rule:${rule.index}`;
          if (!list.selectors.has(selectorKey)) list.selectors.set(selectorKey, {
            key: selectorKey, name: describeGenericSelector(rule), kind: 'selector',
            ruleIndices: [rule.index], tiers: [tierKey], actions: [rule.action.toLowerCase()],
            classes: [...rule.classes], rarities: [...rule.rarities], visual: rule.visual || {},
            selectorLines: rule.ruleLines.slice(1).filter(line => !isDisplayLine(line))
          });
        }
      }
    }
    const tierLists = [...tierListMap.values()].map(list => ({
      ...list,
      ruleIndices: unique(list.ruleIndices),
      genericRuleCount: list.genericRuleCount, genericRuleDescriptors: [...list.genericRuleDescriptors], classNames: [...list.classNames],
      tiers: sortTierEntries([...list.tiers.values()]).map(tier => ({
        ...tier,
        ruleIndices: unique(tier.ruleIndices),
        items: [...tier.items].sort((a, b) => a.localeCompare(b, 'en')),
        genericRuleDescriptors: [...tier.genericRuleDescriptors],
        classNames: [...tier.classNames]
      })),
      items: [...list.items.values()].map(item => ({
        ...item,
        ruleIndices: unique(item.ruleIndices),
        tiers: [...item.tiers], actions: [...item.actions],
        classes: [...item.classes], rarities: [...item.rarities]
      })).sort((a, b) => a.name.localeCompare(b.name, 'en')),
      selectors: [...list.selectors.values()].map(selector => ({ ...selector }))
    }));

    const version = (cleanText.match(/^#\s*VERSION:\s*(.+)$/mi) || [])[1]?.trim() || '';
    const type = (cleanText.match(/^#\s*TYPE:\s*(.+)$/mi) || [])[1]?.trim() || '';
    const genericRules = rules.filter(rule => !rule.hasBaseType);
    return {
      version, type, rules, groups: groupList, items: itemList, tierLists, genericRules,
      ruleCount: rules.length,
      showRuleCount: rules.filter(rule => rule.action.toLowerCase() === 'show').length,
      hideRuleCount: rules.filter(rule => rule.action.toLowerCase() === 'hide').length,
      genericRuleCount: genericRules.length,
      sourceLineCount: lines.length
    };
  }

  function parseCurrencyCatalogue(text) {
    // Compatibility alias: this is now the complete BaseType catalogue.
    return parseFilterModel(text).items;
  }

  function normalizeMode(value) {
    if (value && typeof value === 'object') value = value.mode;
    return value === 'show' || value === 'hide' ? value : 'inherit';
  }

  function getUpdatedAt(value) {
    const timestamp = value && typeof value === 'object' ? Date.parse(value.updatedAt || '') : 0;
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  function getGroupMode(groupOverrides, groupId) {
    return normalizeMode(groupOverrides?.[groupId]);
  }

  function resolveItemMode(item, model, itemOverrides = {}, groupOverrides = {}) {
    const own = normalizeMode(itemOverrides?.[item.name]);
    if (own !== 'inherit') return own;
    const lookup = new Map(model.groups.map(group => [group.id, group]));
    const candidates = item.groupIds
      .map(id => ({ group: lookup.get(id), mode: getGroupMode(groupOverrides, id), raw: groupOverrides?.[id] }))
      .filter(entry => entry.group && entry.mode !== 'inherit')
      .sort((a, b) => b.group.depth - a.group.depth || getUpdatedAt(b.raw) - getUpdatedAt(a.raw));
    return candidates[0]?.mode || 'inherit';
  }

  function getEffectiveItemModes(model, itemOverrides = {}, groupOverrides = {}) {
    const map = {};
    for (const item of model.items) map[item.name] = resolveItemMode(item, model, itemOverrides, groupOverrides);
    return map;
  }

  function findBestGroupMode(rule, groupOverrides, model) {
    const groupsById = new Map(model.groups.map(group => [group.id, group]));
    const candidates = rule.groupIds
      .map(id => ({ id, group: groupsById.get(id), raw: groupOverrides?.[id], mode: getGroupMode(groupOverrides, id) }))
      .filter(entry => entry.group && entry.mode !== 'inherit')
      .sort((a, b) => b.group.depth - a.group.depth || getUpdatedAt(b.raw) - getUpdatedAt(a.raw));
    return candidates[0]?.mode || 'inherit';
  }

  function isDisplayLine(line) {
    return /^\s*(SetFontSize|SetTextColor|SetBorderColor|SetBackgroundColor|PlayAlertSound(?:Positional)?|CustomAlertSound(?:Optional)?|DisableDropSound|PlayEffect|MinimapIcon|PlayAnimation|Beam|PlayMapIcon|Continue)\b/i.test(line);
  }

  function styleLinesFromRule(rule, customSound = false) {
    return rule.ruleLines.slice(1).filter(line => {
      if (!isDisplayLine(line) || /^\s*Continue\b/i.test(line)) return false;
      if (customSound && /^\s*(PlayAlertSound(?:Positional)?|CustomAlertSound(?:Optional)?|DisableDropSound)\b/i.test(line)) return false;
      return true;
    });
  }

  function defaultShowStyle() {
    return [
      '\tSetFontSize 32',
      '\tSetTextColor 255 255 255 255',
      '\tSetBorderColor 35 35 35 255',
      '\tSetBackgroundColor 20 20 20 235'
    ];
  }

  function ensureShowStyle(lines) {
    const hasStyle = lines.some(line => /^\s*(SetFontSize|SetTextColor|SetBorderColor|SetBackgroundColor)\b/i.test(line));
    return hasStyle ? lines : [...lines, ...defaultShowStyle()];
  }

  function makeRule(action, selectors, style = [], soundMeta = null, comment = 'EXCEPCIÓN') {
    const lines = [`${action} # ÑONIDOS - ${comment}`, ...selectors.filter(Boolean)];
    if (action === 'Show') lines.push(...ensureShowStyle(style));
    if (soundMeta && action === 'Show') {
      lines.push(customAlert(soundMeta), '\tDisableDropSound');
    }
    return lines.join('\n');
  }

  function buildItemSelectorRules(item, action, model, soundMeta = null) {
    const variants = item.selectorVariants?.length ? item.selectorVariants : [{
      baseType: item.name, classLines: [], rarityLines: [], ruleIndices: item.ruleIndices || []
    }];
    const output = [];
    const seen = new Set();
    for (const variant of variants) {
      const selectors = unique([...(variant.classLines || []), ...(variant.rarityLines || []), `\tBaseType == "${String(item.name).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`]);
      const signature = selectors.join('\n');
      if (seen.has(signature)) continue;
      seen.add(signature);
      let style = [];
      if (action === 'Show') {
        for (const ruleIndex of variant.ruleIndices || item.ruleIndices || []) {
          const rule = model.rules[ruleIndex];
          if (rule?.action.toLowerCase() === 'show') {
            style = styleLinesFromRule(rule, !!soundMeta);
            if (style.length) break;
          }
        }
      }
      output.push(makeRule(action, selectors, style, soundMeta, `OBJETO ${item.name}`));
    }
    return output;
  }

  function buildGroupSelectorRule(rule, action, soundMeta) {
    let selectors;
    if (rule.baseTypes.length) {
      selectors = [
        ...rule.classSelectorLines.map(line => line.trim()),
        ...rule.raritySelectorLines.map(line => line.trim()),
        ...rule.baseTypeSelectorLines.map(line => line.trim())
      ];
    } else if (rule.classes.length) {
      // Generic rules (for example Class == "Waystones") control objects that
      // NeverSink deliberately handles by class, not by an explicit BaseType.
      selectors = [
        ...rule.classSelectorLines.map(line => line.trim()),
        ...rule.raritySelectorLines.map(line => line.trim()),
        ...rule.baseTypeSelectorLines.map(line => line.trim())
      ];
    } else {
      // No item/class selector exists; preserve the complete condition set so
      // an override cannot accidentally become a global rule for the whole game.
      selectors = rule.ruleLines.slice(1).filter(line => !isDisplayLine(line));
    }
    const safeSelectors = unique(selectors);
    // Never emit an unscoped override: a malformed/empty source rule must not
    // turn a family action into a global Show/Hide for every item in the game.
    if (!safeSelectors.length) return null;
    const style = action === 'Show' && rule.action.toLowerCase() === 'show' ? styleLinesFromRule(rule, !!soundMeta) : [];
    return makeRule(action, safeSelectors, style, soundMeta, `FAMILIA · ${rule.parentId}${rule.childId ? `/${rule.childId}` : ''}`);
  }

  function cloneOriginalRuleForSound(rule, itemName, soundMeta) {
    const output = [];
    let foundBaseType = false;
    for (const line of rule.ruleLines) {
      if (/^\s*BaseType\s*==(?=\s|")/i.test(line)) {
        const indent = /^\s*/.exec(line)[0];
        const quoted = `"${String(itemName).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
        output.push(`${indent}BaseType == ${quoted}`);
        foundBaseType = true;
      } else if (/^\s*(PlayAlertSound(?:Positional)?|CustomAlertSound(?:Optional)?|DisableDropSound)\b/i.test(line)) {
        continue;
      } else {
        output.push(line);
      }
    }
    if (!foundBaseType && itemName !== null) return null;
    const soundLines = [customAlert(soundMeta), '\tDisableDropSound'];
    const continueIndex = output.findIndex(line => /^\s*Continue\b/i.test(line));
    if (continueIndex >= 0) output.splice(continueIndex, 0, ...soundLines);
    else output.push(...soundLines);
    return output.join('\n');
  }

  function normalizeTierOverride(value) {
    return typeof value === 'string' ? value : value?.tier || '';
  }

  function makeTierOverrideRule(sourceRule, targetRule, itemName, soundMeta = null, categoryLabel = '') {
    const conditions = [];
    for (const line of sourceRule.ruleLines.slice(1)) {
      if (/^\s*Continue\b/i.test(line) || isDisplayLine(line)) continue;
      if (/^\s*BaseType\s*==(?=\s|")/i.test(line)) {
        const indent = /^\s*/.exec(line)[0];
        conditions.push(`${indent}BaseType == "${String(itemName).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
      } else {
        conditions.push(line);
      }
    }
    if (!conditions.some(line => /^\s*BaseType\s*==/i.test(line))) return null;
    const action = targetRule.action;
    let style = action.toLowerCase() === 'show' ? styleLinesFromRule(targetRule, !!soundMeta) : [];
    if (soundMeta && action.toLowerCase() === 'show') {
      style.push(customAlert(soundMeta), '\tDisableDropSound');
    }
    const header = `${action} # ÑONIDOS - TIER ${targetRule.tier || 'CUSTOM'} · ${categoryLabel} · ${itemName}`;
    return [header, ...conditions, ...style].join('\n');
  }

  function makeGenericTierOverrideRule(sourceRule, targetRule, selectorLabel = '', categoryLabel = '', soundMeta) {
    const conditions = sourceRule.ruleLines.slice(1).filter(line => !isDisplayLine(line));
    if (!conditions.length) return null;
    const action = targetRule.action;
    const style = action.toLowerCase() === 'show' ? ensureShowStyle(styleLinesFromRule(targetRule, !!soundMeta)) : [];
    if (soundMeta && action.toLowerCase() === 'show') style.push(customAlert(soundMeta), '\tDisableDropSound');
    const header = `${action} # ÑONIDOS - TIER ${targetRule.tier || 'CUSTOM'} · ${categoryLabel} · ${selectorLabel}`;
    return [header, ...conditions, ...style].join('\n');
  }

  // Estimate explicit rules only. A terminal match takes precedence over
  // later fallback rules for the same base. Different variants can coexist.
  function visibilityIndex(model, settings = {}) {
    const {itemOverrides, groupOverrides = {}, tierOverrides, customTiers} = settings;
    const modes = getEffectiveItemModes(model, itemOverrides, groupOverrides);
    const moves = new Map();
    for (const list of model.tierLists) {
      const changes = tierOverrides?.[list.key];
      if (!changes) continue;
      for (const item of [...list.items, ...list.selectors]) {
        const key = item.key || item.name;
        const dest = normalizeTierOverride(changes[key]);
        if (!dest || dest === item.tiers[0]) continue;
        const custom = customTiers?.[list.key]?.find(t => t.id === dest);
        const tier = list.tiers.find(t => t.key === (custom?.styleSourceTier || dest));
        if (tier && !moves.has(key)) moves.set(key, tier.action.toLowerCase());
      }
    }
    return item => {
      const key = item.key || item.name;
      const rules = item.ruleIndices.map(i => model.rules[i]);
      const forced = item.kind === 'selector' ? findBestGroupMode(rules[0], groupOverrides, model) : modes[key];
      if (forced === 'hide' || forced === 'show') return forced;
      if (moves.has(key)) return moves.get(key);
      const outcomes = new Set();
      let terminal = false;
      for (const rule of rules) {
        const lines = rule.ruleLines.slice(1);
        const limited = lines.some(line => /^\s*Continue\b/i.test(line) ||
          (!isDisplayLine(line) && !/^\s*(Class|BaseType)\b/i.test(line)));
        outcomes.add(rule.action.toLowerCase());
        if (!limited) { terminal = true; break; }
      }
      if (!outcomes.has('show')) return 'hide';
      return outcomes.size > 1 || !terminal ? 'mixed' : 'show';
    };
  }

  // Keep assignments bound to category + tier, never to a snapshot of its members.
  function soundPlan(model, settings = {}) {
    const { sounds = {}, tierSounds = {}, tierOverrides = {}, customTiers = {} } = settings;
    const groups = new Map(), byRule = new Map(), byItem = new Map();
    const effective = Object.create(null);
    for (const [name, meta] of Object.entries(sounds)) {
      if (meta && !meta.excluded) effective[name] = meta;
    }
    for (const list of model?.tierLists || []) {
      const tiers = [...list.tiers, ...(customTiers[list.key] || []).filter(t =>
        list.tiers.some(original => original.key === t.styleSourceTier)
      ).map(t => ({...t, key:t.id, custom:true}))];
      for (const tier of tiers) {
        const key = list.key + ':' + tier.key;
        groups.set(key, {key, list, tier, members:[], audio:tierSounds[key]});
      }
      for (const item of [...list.items, ...list.selectors]) {
        const name = item.key || item.name;
        const dest = normalizeTierOverride(tierOverrides[list.key]?.[name]);
        const original = item.tiers[0];
        const group = groups.get(list.key + ':' + dest) || groups.get(list.key + ':' + original);
        if (!group) continue;
        group.members.push(item);
        if (!group.audio) continue;
        if (!byItem.has(name)) byItem.set(name, []);
        byItem.get(name).push(group);
        if (sounds[name]) continue;
        if (!effective[name] || group.tier.key !== original) effective[name] = group.audio;
        for (const index of item.ruleIndices) {
          if ((model.rules[index].tier || 'untiered') !== original) continue;
          if (!byRule.has(index)) byRule.set(index, new Map());
          const ruleSounds = byRule.get(index);
          if (!ruleSounds.has(name)) ruleSounds.set(name, group.audio);
        }
      }
    }
    function forRule(name, index) {
      return sounds[name]?.excluded ? null : sounds[name] || byRule.get(index)?.get(name);
    }
    return {groups, effective, byItem, forRule};
  }

  function buildTierOverrideRules(model, tierOverrides = {}, customTiers = {}, soundAssignments = {}, effectiveModes = {}, groupOverrides = {}, plan) {
    const output = [];
    const unsupported = [];
    const matchedSounds = new Set();
    for (const list of model.tierLists || []) {
      const overrides = tierOverrides?.[list.key] || {};
      const custom = customTiers?.[list.key] || [];
      const tiersByKey = new Map(list.tiers.map(tier => [tier.key, tier]));
      for (const customTier of custom) {
        const styleTier = tiersByKey.get(customTier.styleSourceTier);
        if (!styleTier) continue;
        tiersByKey.set(customTier.id, { ...styleTier, key: customTier.id, tier: customTier.label, label: customTier.label, custom: true });
      }
      const itemsByName = new Map([
        ...list.items.map(item => [item.name, { ...item, key: item.name, kind: 'base' }]),
        ...(list.selectors || []).map(item => [item.key, item])
      ]);
      for (const [itemName, rawTarget] of Object.entries(overrides)) {
        const targetKey = normalizeTierOverride(rawTarget);
        if (!targetKey) continue;
        const item = itemsByName.get(itemName);
        const targetTier = tiersByKey.get(targetKey);
        if (!item || !targetTier) { unsupported.push(`${list.key}: ${itemName}`); continue; }
        if (item.tiers[0] === targetKey) continue;
        // Explicit item/family visibility is deliberately stronger than tier styling.
        if (item.kind === 'selector' && findBestGroupMode(model.rules[item.ruleIndices[0]], groupOverrides, model) !== 'inherit') continue;
        if (effectiveModes[itemName] === 'hide' || effectiveModes[itemName] === 'show') continue;
        const soundMeta = plan.forRule(itemName, item.ruleIndices[0]) || null;
        let generated = 0;
        for (const sourceIndex of item.ruleIndices) {
          const sourceRule = model.rules[sourceIndex];
          if (!sourceRule) continue;
          const originalTier = sourceRule.tier || 'untiered';
          const itemOriginalTier = item.tiers[0] || 'untiered';
          // A BaseType can appear again in later fallback/exception rules
          // (for example an exhide catch-all). Clone only its first tiered
          // classification rule, not every later occurrence of that BaseType.
          if (originalTier !== itemOriginalTier) continue;
          const targetRule = targetTier.ruleIndices.map(index => model.rules[index]).find(rule => rule && rule.action.toLowerCase() === targetTier.action.toLowerCase())
            || targetTier.ruleIndices.map(index => model.rules[index]).find(Boolean);
          if (!targetRule) continue;
          const cloned = item.kind === 'selector'
            ? makeGenericTierOverrideRule(sourceRule, targetRule, item.name, list.label, soundMeta)
            : makeTierOverrideRule(sourceRule, targetRule, itemName, soundMeta, list.label);
          if (cloned) { output.push(cloned); generated++; }
        }
        if (!generated) unsupported.push(`${list.key}: ${itemName}`);
        else if (soundMeta && targetTier.action.toLowerCase() === 'show') matchedSounds.add(itemName);
      }
    }
    return { rules: output, unsupported, matchedSounds };
  }

  function buildCustomizedFilter(filterText, sounds = {}, groupOverrides = {}, itemOverrides = {}, tierOverrides = {}, customTiers = {}, tierSounds = {}) {
    if (typeof filterText !== 'string' || !filterText.trim()) throw new Error('Primero carga un filtro real de NeverSink.');
    const model = parseFilterModel(filterText);
    if (!model.rules.length) throw new Error('El archivo no contiene bloques Show/Hide válidos. No se ha modificado.');

    const plan = soundPlan(model, {sounds, tierSounds, tierOverrides, customTiers});
    const soundAssignments = plan.effective;
    const normalizedGroupOverrides = groupOverrides || {};
    const normalizedItemOverrides = itemOverrides || {};
    const prefixItemRules = [];
    const prefixSoundRules = [];
    const prefixGroupRules = [];
    const inlineSoundRules = new Map();
    const unsupported = [];
    const matchedSounds = new Set();
    const modelItems = new Map(model.items.map(item => [item.name, item]));
    const effectiveModes = getEffectiveItemModes(model, normalizedItemOverrides, normalizedGroupOverrides);
    const tierResult = buildTierOverrideRules(model, tierOverrides || {}, customTiers || {}, soundAssignments || {}, effectiveModes, normalizedGroupOverrides, plan);
    const prefixTierRules = tierResult.rules;
    tierResult.matchedSounds.forEach(name => matchedSounds.add(name));
    unsupported.push(...tierResult.unsupported);

    // Item exceptions are first: an individual choice wins over every family.
    for (const [itemName, rawMode] of Object.entries(normalizedItemOverrides)) {
      const mode = normalizeMode(rawMode);
      if (mode === 'inherit') continue;
      const item = modelItems.get(itemName);
      if (!item) continue;
      const sound = mode === 'show' ? soundAssignments[itemName] : null;
      prefixItemRules.push(...buildItemSelectorRules(item, mode === 'show' ? 'Show' : 'Hide', model, sound));
      if (sound) matchedSounds.add(itemName);
    }

    // Family/subfamily exceptions are created from every executable rule in
    // the selected NeverSink section, including class-only generic rules.
    const familyRuleKeys = new Set();
    for (const rule of model.rules) {
      const mode = findBestGroupMode(rule, normalizedGroupOverrides, model);
      if (mode === 'inherit') continue;
      const selector = '@rule:' + rule.index;
      const audio = mode === 'show' && plan.forRule(selector, rule.index);
      const generated = buildGroupSelectorRule(rule, mode === 'show' ? 'Show' : 'Hide', audio);
      if (generated && audio) matchedSounds.add(selector);
      if (!generated) continue;
      const signature = `${mode}\n${generated}`;
      if (familyRuleKeys.has(signature)) continue;
      familyRuleKeys.add(signature);
      prefixGroupRules.push(generated);
    }

    const visibility = visibilityIndex(model, {itemOverrides, groupOverrides, tierOverrides, customTiers});
    // Sound-only rules keep their original location and every original
    // condition/Continue decorator. Visibility overrides use the prefix rules.
    for (const [itemName, soundMeta] of Object.entries(soundAssignments)) {
      if (itemName.startsWith('@rule:')) {
        const rule = model.rules[Number(itemName.slice(6))];
        if (!rule || matchedSounds.has(itemName) || rule.action.toLowerCase() !== 'show' ||
            findBestGroupMode(rule, normalizedGroupOverrides, model) !== 'inherit') continue;
        const selector = {key:itemName, kind:'selector', ruleIndices:[rule.index]};
        if (visibility(selector) === 'hide') continue;
        inlineSoundRules.set(rule.start, [cloneOriginalRuleForSound(rule, null, soundMeta)]);
        matchedSounds.add(itemName);
        continue;
      }
      const item = modelItems.get(itemName);
      if (!item) { unsupported.push(itemName); continue; }
      const mode = effectiveModes[itemName] || 'inherit';
      if (visibility(item) === 'hide') continue;
      const hasTierOverride = Object.values(tierOverrides || {}).some(category => normalizeTierOverride(category?.[itemName]));
      if (hasTierOverride && tierResult.matchedSounds.has(itemName)) continue;
      if (mode === 'hide') continue;
      if (normalizeMode(normalizedItemOverrides[itemName]) === 'show') {
        matchedSounds.add(itemName); // already embedded in the item Show rule
        continue;
      }
      if (mode === 'show') {
        prefixSoundRules.push(...buildItemSelectorRules(item, 'Show', model, soundMeta));
        matchedSounds.add(itemName);
        continue;
      }
      let matched = false;
      for (const ruleIndex of item.ruleIndices) {
        const rule = model.rules[ruleIndex];
        if (rule.action.toLowerCase() !== 'show') continue;
        const audio = plan.forRule(itemName, ruleIndex);
        if (!audio) continue;
        const clone = cloneOriginalRuleForSound(rule, itemName, audio);
        if (!clone) continue;
        if (!inlineSoundRules.has(rule.start)) inlineSoundRules.set(rule.start, []);
        inlineSoundRules.get(rule.start).push(clone);
        matched = true;
      }
      if (matched) matchedSounds.add(itemName);
      else unsupported.push(itemName);
    }

    const hasOverrides = prefixItemRules.length || prefixSoundRules.length || prefixGroupRules.length || prefixTierRules.length || inlineSoundRules.size;
    if (!hasOverrides) {
      return {
        text: filterText, matchedSounds: [], audioFiles: [], unsupported,
        hiddenCount: 0, shownCount: 0, ruleOverrideCount: 0,
        itemCount: model.items.length, groupCount: model.groups.length,
        genericRuleCount: model.genericRuleCount, model
      };
    }

    const eol = /\r\n/.test(filterText) ? '\r\n' : '\n';
    const lines = filterText.split(/\r?\n/); // preserve an existing BOM in its original header line
    const firstRuleStart = model.rules[0].start;
    const prefix = [];
    if (prefixItemRules.length) {
      prefix.push('# ============================================================================', '# ÑONIDOS - EXCEPCIONES INDIVIDUALES (prioridad máxima)', '# ============================================================================', ...prefixItemRules.flatMap(rule => [rule, '']));
    }
    if (prefixSoundRules.length) {
      prefix.push('# ============================================================================', '# ÑONIDOS - SONIDOS PARA OBJETOS RESTAURADOS POR FAMILIA', '# ============================================================================', ...prefixSoundRules.flatMap(rule => [rule, '']));
    }
    if (prefixGroupRules.length) {
      prefix.push('# ============================================================================', '# ÑONIDOS - AJUSTES DE FAMILIA (sobre el filtro original)', '# ============================================================================', ...prefixGroupRules.flatMap(rule => [rule, '']));
    }
    if (prefixTierRules.length) {
      prefix.push('# ============================================================================', '# ÑONIDOS - AJUSTES DE TIER (conserva selectores y condiciones originales)', '# ============================================================================', ...prefixTierRules.flatMap(rule => [rule, '']));
    }

    const output = [];
    for (let index = 0; index < lines.length; index++) {
      if (index === firstRuleStart && prefix.length) output.push(...prefix);
      const inline = inlineSoundRules.get(index);
      if (inline?.length) {
        output.push('# ÑONIDOS - sonido personalizado; conserva el orden y las condiciones originales');
        for (const rule of inline) output.push(rule, '');
      }
      output.push(lines[index]);
    }
    const textOut = output.join(eol);
    // Deduplicate shared audio even when multiple conditional rules refer to it.
    const files = new Map();
    for (const audio of [...Object.values(sounds), ...Object.values(tierSounds)]) {
      if (audio?.zipName && textOut.includes(`CustomAlertSound "sounds/${audio.zipName}"`)) files.set(audio.zipName, audio);
    }
    const hiddenCount = Object.values(normalizedItemOverrides).filter(value => normalizeMode(value) === 'hide').length + Object.values(normalizedGroupOverrides).filter(value => normalizeMode(value) === 'hide').length;
    const shownCount = Object.values(normalizedItemOverrides).filter(value => normalizeMode(value) === 'show').length + Object.values(normalizedGroupOverrides).filter(value => normalizeMode(value) === 'show').length;
    return {
      text: textOut, audioFiles: [...files.values()], matchedSounds: [...matchedSounds], unsupported,
      hiddenCount, shownCount,
      ruleOverrideCount: prefixItemRules.length + prefixSoundRules.length + prefixGroupRules.length + prefixTierRules.length,
      itemCount: model.items.length, groupCount: model.groups.length,
      genericRuleCount: model.genericRuleCount, model
    };
  }

  // Audio-only export. Every generated block must cover exactly its original
  // selectors once. In particular a Continue must never run twice for one base.
  const audioLine = /^\s*(?:PlayAlertSound(?:Positional)?|CustomAlertSound(?:Optional)?|DisableDropSound(?:IfAlertSound)?|EnableDropSound(?:IfAlertSound)?)\b/i;
  const exactBase = /^\s*BaseType\s*==(?=\s|")/i;
  const plainBase = /^\s*BaseType\s*==(?:\s*"(?:\\.|[^"\\])*")+\s*$/i;

  function verifyOriginalRules(original, result, visualOnly=false) {
    if (original === result) return true;
    const before = parseFilterModel(original).rules;
    const after = parseFilterModel(result).rules;
    const failure = line => { throw new Error(`Exportación detenida. La regla de la línea ${line} difiere del filtro base.`); };
    const signature = (rule, split) => JSON.stringify(rule.ruleLines
      .filter(line => visualOnly ? !/^\s*Set(?:FontSize|TextColor|BorderColor|BackgroundColor)\b/i.test(line) : !audioLine.test(line))
      .map(line => split && exactBase.test(line) ? 'BaseType ==' : line));
    let position = 0;
    for (const rule of before) {
      const split = rule.baseTypeSelectorLines.length === 1 && plainBase.test(rule.baseTypeSelectorLines[0]);
      const reference = signature(rule, split);
      const remaining = new Set(rule.baseTypes);
      do {
        const part = after[position++];
        if (!part || signature(part, split) !== reference) failure(rule.start+1);
        if (!split) break;
        if (!part.baseTypes.length || !plainBase.test(part.baseTypeSelectorLines[0])) failure(rule.start+1);
        for (const name of part.baseTypes) if (!remaining.delete(name)) failure(rule.start+1);
      } while (remaining.size);
    }
    if (position !== after.length) failure(after[position].start+1);
    return true;
  }

  function buildOriginalFilter(text, sounds = {}, tierSounds = {}) {
    const model = parseFilterModel(text);
    if (!model.rules.length) throw new Error('El filtro base no contiene reglas.');
    const plan = soundPlan(model, {sounds, tierSounds});
    const files = new Map(), matched = new Set(), unsupported = new Set();
    const visible = visibilityIndex(model);
    const hidden = new Set(model.items.filter(item => visible(item) === 'hide').map(item => item.name));
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const out = [];
    let cursor = 0;
    for (const rule of model.rules) {
      if (rule.action.toLowerCase() !== 'show') continue;
      const names = rule.baseTypes.length ? rule.baseTypes : ['@rule:' + rule.index];
      const targets = names.filter(name => !hidden.has(name) && plan.forRule(name, rule.index));
      if (!targets.length) continue;
      if (rule.baseTypes.length && (rule.baseTypeSelectorLines.length !== 1 || !plainBase.test(rule.baseTypeSelectorLines[0]))) {
        targets.forEach(name => unsupported.add(name));
        continue;
      }
      out.push(...lines.slice(cursor,rule.start));
      const remaining = new Set(rule.baseTypes);
      const render = (bases, audio) => {
        const block = rule.ruleLines.filter(line => !audio || !audioLine.test(line)).map(line => {
          if (!exactBase.test(line) || bases.length === rule.baseTypes.length) return line;
          const values = bases.map(name => '"' + name.replace(/[\\"]/g, '\\$&') + '"');
          return line.match(/^\s*/)[0] + 'BaseType == ' + values.join(' ');
        });
        if (audio) {
          if (!/^[\w.-]+$/.test(audio.zipName) || files.has(audio.zipName) && files.get(audio.zipName).id !== audio.id)
            throw new Error('El nombre del archivo de audio no es válido o está duplicado.');
          files.set(audio.zipName, audio);
          const index = block.findIndex(line => /^\s*Continue\b/i.test(line));
          block.splice(index < 0 ? block.length : index, 0, customAlert(audio), '\tDisableDropSound');
        }
        out.push(...block);
      };
      for (const name of targets) {
        render(rule.baseTypes.length ? [name] : [], plan.forRule(name, rule.index));
        remaining.delete(name);
        matched.add(name);
      }
      if (remaining.size) render([...remaining], null);
      // Keep descriptive comments, including waypoint and section boundaries.
      out.push(...lines.slice(rule.start+1,rule.end).filter(line => /^\s*(?:#|$)/.test(line)));
      cursor = rule.end;
    }
    let result = text;
    if (cursor) {
      out.push(...lines.slice(cursor));
      result = (text.startsWith('\uFEFF') ? '\uFEFF' : '') + out.join(eol);
      verifyOriginalRules(text, result);
    }
    return {text:result, model, matchedSounds:[...matched], audioFiles:[...files.values()],
      unsupported:[...unsupported], hiddenCount:0, shownCount:0, ruleOverrideCount:0};
  }

  // Style a generated filter only after its audio and visibility rules have been resolved.
  // Match generic selectors by their source, never by a changing line number.
  function appearanceKey(rule) {
    return '@selector:'+JSON.stringify([rule.header,...rule.ruleLines.slice(1)
      .filter(line=>!isDisplayLine(line) && !audioLine.test(line)).map(line=>line.trim())]);
  }

  const appearanceCommands = {
    textColor:'SetTextColor', backgroundColor:'SetBackgroundColor',
    borderColor:'SetBorderColor', fontSize:'SetFontSize'
  };
  function appearanceLines(patch) {
    const commands=new Map();
    for (const [key,command] of Object.entries(appearanceCommands)) {
      if (!Object.hasOwn(patch,key)) continue;
      const value=patch[key];
      const valid=key==='fontSize' ? Number.isInteger(value)&&value>=18&&value<=45 :
        Array.isArray(value)&&[3,4].includes(value.length)&&value.every(n=>Number.isInteger(n)&&n>=0&&n<=255);
      if (!valid) throw Error('Valor de apariencia no válido para '+command);
      commands.set(command.toLowerCase(),'\t'+command+' '+(key==='fontSize'?value:value.join(' ')));
    }
    return [...commands.values()];
  }

  function applyAppearance(text, changes={}) {
    if (!Object.keys(changes).length) return text;
    const model=parseFilterModel(text);
    const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
    const out=[];
    let cursor=0;
    for (const rule of model.rules) {
      if (rule.action.toLowerCase()!=='show') continue;
      const partitions=new Map();
      for (const name of rule.baseTypes.length?rule.baseTypes:[appearanceKey(rule)]) {
        const commands=Object.hasOwn(changes,name)?appearanceLines(changes[name]):[];
        const signature=commands.join('\n');
        if (!partitions.has(signature)) partitions.set(signature,{commands,names:[]});
        partitions.get(signature).names.push(name);
      }
      if (partitions.size===1 && partitions.has('')) continue;
      if (rule.baseTypes.length && (rule.baseTypeSelectorLines.length!==1 || !plainBase.test(rule.baseTypeSelectorLines[0])))
        throw Error('No se puede aislar la apariencia sin cambiar las condiciones de la línea '+(rule.start+1));
      out.push(...lines.slice(cursor,rule.start));
      for (const {commands,names} of partitions.values()) {
        const keys=new Set(commands.map(c=>c.trim().split(' ')[0].toLowerCase()));
        const block=rule.ruleLines.filter(line=>!keys.has(line.trim().split(/\s/)[0].toLowerCase()))
          .map(line=>partitions.size>1 && exactBase.test(line)?
            line.match(/^\s*/)[0]+'BaseType == '+names.map(n=>JSON.stringify(n)).join(' '):line);
        const pos=block.findIndex(line=>/^\s*Continue\b/i.test(line));
        block.splice(pos<0?block.length:pos,0,...commands);
        out.push(...block);
      }
      out.push(...lines.slice(rule.start+1,rule.end).filter(line=>/^\s*(?:#|$)/.test(line)));
      cursor=rule.end;
    }
    if (!cursor) return text;
    out.push(...lines.slice(cursor));
    const result=(text.startsWith('\uFEFF')?'\uFEFF':'')+out.join(text.includes('\r\n')?'\r\n':'\n');
    verifyOriginalRules(text,result,true);
    return result;
  }


  // Apply volume after rule generation. Partition exact BaseTypes so changing one
  // item's volume cannot double-trigger a Continue or affect its neighbours.
  function alertVolume(mix,name,key,base){
    return [mix?.items?.[name],mix?.tiers?.[key],mix?.master,base].find(v=>Number.isInteger(v)&&v>=0&&v<=300);
  }
  function sourceVolume(visual){
    const value=visual?.customAlertSound||visual?.alertSound||'';
    const match=value.trim().match(/^(?:"[^"]+"|\S+)\s+(\d+)/);
    return match?Math.min(300,+match[1]):100;
  }
  function applyVolumes(text,doc){
    const mix=doc.mix||{};
    const valid=v=>Number.isInteger(v)&&v>=0&&v<=300;
    if(!valid(mix.master)&&!Object.keys(mix.items||{}).length&&!Object.keys(mix.tiers||{}).length)return text;
    const model=parseFilterModel(text),lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
    const alert=/^([ \t]*(?:CustomAlertSound(?:Optional)?|PlayAlertSound(?:Positional)?)[ \t]+)("[^"\r\n]+"|[^\s#]+)(?:[ \t]+\d+)?([ \t]*(?:#.*)?)$/i;
    const fallback=new Map(), byFile=new Map();
    if(Object.keys(mix.tiers||{}).length){
      const plan=soundPlan(parseFilterModel(doc.filterText||text),doc);
      for(const [key,g] of plan.groups){
        if(g.audio?.zipName){const path='sounds/'+g.audio.zipName;byFile.set(path,byFile.has(path)?null:key)}
        for(const m of g.members){
          const name=m.key||m.name;
          if(!fallback.has(name))fallback.set(name,key);
          else if(fallback.get(name)!==key)fallback.set(name,null);
        }
      }
    }
    const out=[];let cursor=0;
    for(const rule of model.rules){
      if(rule.action.toLowerCase()!=='show'||!rule.ruleLines.some(l=>alert.test(l)))continue;
      const groups=new Map();
      for(const name of rule.baseTypes.length?rule.baseTypes:['@rule:'+rule.index]){
        const keys=rule.typeTags.map(t=>t.toLowerCase()+':'+(rule.tier||'untiered'));
        const path=rule.ruleLines.map(l=>l.match(alert)?.[2]?.replace(/^"|"$/g,'')).find(p=>byFile.has(p));
        const key=byFile.get(path)||keys.find(k=>valid(mix.tiers?.[k]))||keys[0]||fallback.get(name);
        const value=alertVolume(mix,name,key);
        if(!groups.has(value))groups.set(value,[]);
        groups.get(value).push(name);
      }
      if(groups.size===1&&groups.has(undefined))continue;
      if(groups.size>1&&(rule.baseTypeSelectorLines.length!==1||!plainBase.test(rule.baseTypeSelectorLines[0])))
        throw Error('No se puede separar el volumen en la línea '+(rule.start+1)+' sin cambiar condiciones.');
      out.push(...lines.slice(cursor,rule.start));
      for(const [value,names] of groups){
        for(const line of rule.ruleLines){
          if(groups.size>1&&exactBase.test(line)){
            out.push(line.match(/^\s*/)[0]+'BaseType == '+names.map(n=>JSON.stringify(n)).join(' '));
          }else out.push(value===undefined?line:line.replace(alert,(all,command,clip,comment)=>
            /^"?none"?$/i.test(clip)?all:command+clip+' '+value+comment));
        }
      }
      out.push(...lines.slice(rule.start+1,rule.end).filter(l=>/^\s*(?:#|$)/.test(l)));
      cursor=rule.end;
    }
    if(!cursor)return text;
    const result=(text.startsWith('\uFEFF')?'\uFEFF':'')+out.concat(lines.slice(cursor)).join(text.includes('\r\n')?'\r\n':'\n');
    verifyOriginalRules(text,result);
    return result;
  }


  global.NonidosEngine = {
    applyVolumes, alertVolume, sourceVolume,
    appearanceKey, applyAppearance,
    buildOriginalFilter, verifyOriginalRules,
    build: '0.13.1',
    soundPlan,
    visibilityIndex,
    parseFilterModel,
    parseCurrencyCatalogue,
    parseRuleBlocks: text => parseFilterModel(text).rules,
    buildCustomizedFilter,
    getEffectiveItemModes,
    resolveItemMode,
    normalizeMode,
    normalizeTierOverride,
    friendlyTypeLabel,
    describeGenericSelector
  };
})(window);

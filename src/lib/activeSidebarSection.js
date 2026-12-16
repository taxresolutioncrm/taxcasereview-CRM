// Match route segments, not arbitrary prefixes (e.g. /employees is not /employee).
export function activeSidebarSection(pathname, sections) {
  for (const section of sections) {
    if (section.always) continue
    if (section.items.some(item => item.path !== '/' && (pathname === item.path || pathname.startsWith(item.path + '/')))) return section.key
  }
  return null
}

// Tax Case Review (TCR) — Training & Help Center content (v0.1 Draft).
// Static content only. Shown ONLY to the TCR tenant (HELP_TENANT); other offices never see it.
export const HELP_CRM = 'tcr'
export const HELP_TENANT = '61a89aef-0e7e-4ea2-b222-44ab2024655a'
export const HELP_VERSION = '0.1 Draft'
export const HELP_DATE = '2026-12-22'
export const HELP_MANUAL_URL = '/help/TCR_CRM_Training_Manual_v0.1_Draft.pdf'

export const HELP_CATEGORIES = [
  { id: 'start', en: 'Getting started', es: 'Primeros pasos' },
  { id: 'clients', en: 'Clients and cases', es: 'Clientes y casos' },
  { id: 'work', en: 'Notes, time and tasks', es: 'Notas, tiempo y tareas' },
  { id: 'docs', en: 'Documents and communication', es: 'Documentos y comunicación' },
  { id: 'money', en: 'Billing and reports', es: 'Facturación e informes' },
  { id: 'close', en: 'Closing work', es: 'Cierre de trabajo' },
]
export const HELP_ROLES = [
  { id: 'all', en: 'Everyone', es: 'Todos' },
  { id: 'associate', en: 'Associate', es: 'Asociado' },
  { id: 'para', en: 'Para', es: 'Para' },
  { id: 'management', en: 'Management', es: 'Gerencia' },
  { id: 'admin', en: 'Administrator', es: 'Administrador' },
]
export const HELP_EVIDENCE = {
  source: { en: 'Confirmed in the CRM code (not clicked through)', es: 'Confirmado en el código del CRM (no probado en pantalla)' },
  db: { en: 'Confirmed in the code and a read-only database check on Dec 22, 2026', es: 'Confirmado en el código y en una revisión de solo lectura de la base de datos el 22 de dic. de 2026' },
  notverified: { en: 'Not verified — do not promise this to a client', es: 'No verificado — no se lo prometa a un cliente' },
}

export const HELP_TOPICS = [
  { id: 'find-client', cat: 'start', roles: ['all'], ev: 'source',
    title: { en: 'Find a client', es: 'Buscar un cliente' },
    steps: { en: ['Use the global search or the Clients page.', 'Open the client file and check the name and the assigned Associate.', 'For your own work list, use the Clients filters, including representative.'],
             es: ['Use la búsqueda global o la página Clients.', 'Abra el archivo del cliente y verifique el nombre y el Asociado asignado.', 'Para su propia lista de trabajo, use los filtros de Clients, incluido el representante.'] },
    note: { en: 'A client may have several cases or none. Do not count the same client twice in a client-level report.', es: 'Un cliente puede tener varios casos o ninguno. No cuente al mismo cliente dos veces en un informe de clientes.' } },
  { id: 'client-vs-case', cat: 'clients', roles: ['all'], ev: 'db',
    title: { en: 'Client file and Cases', es: 'Archivo del cliente y casos' },
    steps: { en: ['Do daily work in the client file. Its tabs are Overview, Notes, Tasks, Docs, Financial Profile, SMS, Invoices, Payments, Cases, Tax Organizer, Activity Report, Calls and Transactions.', 'Use the Cases page to create or track one specific case.', 'The client file status (Active / Not Active) and the case status are separate controls.'],
             es: ['Haga el trabajo diario en el archivo del cliente. Sus pestañas son Overview, Notes, Tasks, Docs, Financial Profile, SMS, Invoices, Payments, Cases, Tax Organizer, Activity Report, Calls y Transactions.', 'Use la página Cases para crear o dar seguimiento a un caso específico.', 'El estado del archivo del cliente (Active / Not Active) y el estado del caso son controles separados.'] } },
  { id: 'new-client', cat: 'clients', roles: ['associate', 'para'], ev: 'notverified',
    title: { en: 'Add a new client', es: 'Agregar un cliente nuevo' },
    steps: { en: ['Search first so you do not create a duplicate.', 'Use Add Client on the Clients page and enter only verified information.', 'Reopen the client, check the details and open the Cases tab to see whether a case exists.'],
             es: ['Busque primero para no crear un duplicado.', 'Use Add Client en la página Clients e ingrese solo información verificada.', 'Vuelva a abrir el cliente, revise los datos y abra la pestaña Cases para ver si existe un caso.'] },
    note: { en: 'Whether a new client automatically creates a case in TCR has not been tested.', es: 'No se ha probado si en TCR un cliente nuevo crea un caso automáticamente.' } },
  { id: 'new-case', cat: 'clients', roles: ['associate', 'para'], ev: 'source',
    title: { en: 'Create a case', es: 'Crear un caso' },
    steps: { en: ['Open the Cases page and check the client’s existing cases first.', 'Add the case and pick the correct client.', 'Choose the approved case type and status. Enter only verified tax years, amounts and dates.', 'Check that the new case appears with its case number.'],
             es: ['Abra la página Cases y revise primero los casos existentes del cliente.', 'Agregue el caso y elija al cliente correcto.', 'Elija el tipo de caso y el estado aprobados. Ingrese solo años fiscales, montos y fechas verificados.', 'Verifique que el caso nuevo aparezca con su número.'] } },
  { id: 'case-notes', cat: 'work', roles: ['all'], ev: 'db',
    title: { en: 'Where notes go: client Case Notes vs Case View notes', es: 'Dónde van las notas: Case Notes del cliente y notas de la vista del caso' },
    steps: { en: ['Write work notes in the client file → Notes. Say what happened, why it matters and the next step.', 'Leave Visible to client unchecked unless sharing is approved.', 'Notes written inside a case stay with that case. They do not appear in the client file notes.', 'When you change a Case Status, the CRM adds a short automatic client note about the change.', 'Case notes record who last edited them.'],
             es: ['Escriba las notas de trabajo en el archivo del cliente → Notes. Diga qué ocurrió, por qué importa y el siguiente paso.', 'Deje sin marcar Visible to client a menos que compartirlo esté aprobado.', 'Las notas escritas dentro de un caso se quedan con ese caso. No aparecen en las notas del archivo del cliente.', 'Cuando cambia un estado de caso, el CRM agrega una nota automática breve en el cliente.', 'Las notas del caso registran quién las editó por última vez.'] } },
  { id: 'log-time', cat: 'work', roles: ['associate', 'para'], ev: 'source',
    title: { en: 'Log time and copy to notes', es: 'Registrar tiempo y copiar a notas' },
    steps: { en: ['Enter the actual hours and open Log Time.', 'Complete the description.', 'Choose Copy to Notes (saves a note) or Time Entry Only (saves no note).', 'Save. With Copy to Notes the time entry and the note are saved together.'],
             es: ['Ingrese las horas reales y abra Log Time.', 'Complete la descripción.', 'Elija Copy to Notes (guarda una nota) o Time Entry Only (no guarda nota).', 'Guarde. Con Copy to Notes el registro de tiempo y la nota se guardan juntos.'] },
    note: { en: 'You must choose one of the two options before you can save. Copy to Notes needs a completed description.', es: 'Debe elegir una de las dos opciones antes de guardar. Copy to Notes necesita una descripción completa.' } },
  { id: 'account-exit', cat: 'work', roles: ['all'], ev: 'db',
    title: { en: 'Account Documentation prompt', es: 'Aviso de documentación de la cuenta' },
    steps: { en: ['For TCR this prompt is currently switched off, so it does not appear when you leave a client file.', 'Write your note in Notes anyway.', 'If management turns it on, you will confirm “I verify that I have documented all activity for this account visit.” The confirmation does not create a note.'],
             es: ['Para TCR este aviso está actualmente desactivado, así que no aparece al salir de un archivo de cliente.', 'Escriba su nota en Notes de todos modos.', 'Si la gerencia lo activa, confirmará “I verify that I have documented all activity for this account visit.” La confirmación no crea una nota.'] } },
  { id: 'tasks', cat: 'work', roles: ['all'], ev: 'source',
    title: { en: 'Tasks and follow-ups', es: 'Tareas y seguimientos' },
    steps: { en: ['From the client file choose Quick Actions → Add Task, or open the Tasks tab.', 'Enter a specific title, priority and due date, and choose who the task is Assigned To.', 'Mark a task complete only after the work is done and documented.'],
             es: ['Desde el archivo del cliente elija Quick Actions → Add Task, o abra la pestaña Tasks.', 'Ingrese un título específico, la prioridad y la fecha de vencimiento, y elija a quién se asigna la tarea (Assigned To).', 'Marque una tarea como completa solo después de hacer y documentar el trabajo.'] },
    note: { en: 'Which roles may assign tasks to others is not verified.', es: 'No está verificado qué roles pueden asignar tareas a otras personas.' } },
  { id: 'deadlines', cat: 'work', roles: ['all'], ev: 'db',
    title: { en: 'Agency deadlines', es: 'Fechas límite de agencias' },
    steps: { en: ['Open Deadlines and select + Add Deadline.', 'Enter the name, client, type and verified due date.', 'Also enter the date in the client IRS Deadline field and the case IRS Deadline field when they apply.', 'Create a task due before the deadline.'],
             es: ['Abra Deadlines y seleccione + Add Deadline.', 'Ingrese el nombre, el cliente, el tipo y la fecha verificada.', 'Ingrese también la fecha en el campo IRS Deadline del cliente y en el IRS Deadline del caso cuando corresponda.', 'Cree una tarea con vencimiento antes de la fecha límite.'] },
    note: { en: 'The Deadlines module, the client IRS Deadline and the case IRS Deadline are not synchronized.', es: 'El módulo Deadlines, el IRS Deadline del cliente y el IRS Deadline del caso no se sincronizan.' } },
  { id: 'documents', cat: 'docs', roles: ['all'], ev: 'db',
    title: { en: 'Save documents and the client portal', es: 'Guardar documentos y el portal del cliente' },
    steps: { en: ['Open the client file → Docs and check the client name.', 'Select + Add Doc and choose the correct folder.', 'The Client Portal quick action makes a portal sign-in link and can send it by email or text.', 'You will not be notified when a client uploads a document. Check Docs.'],
             es: ['Abra el archivo del cliente → Docs y verifique el nombre del cliente.', 'Seleccione + Add Doc y elija la carpeta correcta.', 'La acción rápida Client Portal crea un enlace de acceso al portal y puede enviarlo por correo o mensaje de texto.', 'No recibirá aviso cuando un cliente cargue un documento. Revise Docs.'] },
    note: { en: 'Delivery of the portal link was not tested.', es: 'No se probó la entrega del enlace del portal.' } },
  { id: 'comms', cat: 'docs', roles: ['all'], ev: 'notverified',
    title: { en: 'Contact the client', es: 'Comunicarse con el cliente' },
    steps: { en: ['Verify the client and contact method and use only approved channels.', 'SMS and Calls are tabs in the client file. TCR also has an AI Call quick action (IRS / State Agent).', 'End each contact with a next step and a note. If contact fails, record it as an attempt.'],
             es: ['Verifique al cliente y el medio de contacto y use solo canales aprobados.', 'SMS y Calls son pestañas del archivo del cliente. TCR también tiene la acción rápida AI Call (IRS / State Agent).', 'Termine cada contacto con un siguiente paso y una nota. Si no logra el contacto, regístrelo como intento.'] } },
  { id: 'quick-actions', cat: 'clients', roles: ['associate', 'management'], ev: 'source',
    title: { en: 'Quick Actions', es: 'Acciones rápidas' },
    steps: { en: ['The client file lists eleven quick actions: Schedule, Add Task, Send Fax, E-Signature, Pre-Fill 8821/2848, Pre-Fill State POA, Addendum, Rewrite, Client Portal, Tax Organizer and AI Call.', 'They are present in the CRM, but none was used live during testing.', 'Treat Addendum and Rewrite as management-authorized only until TCR management approves them for staff.'],
             es: ['El archivo del cliente muestra once acciones rápidas: Schedule, Add Task, Send Fax, E-Signature, Pre-Fill 8821/2848, Pre-Fill State POA, Addendum, Rewrite, Client Portal, Tax Organizer y AI Call.', 'Están presentes en el CRM, pero ninguna se usó en vivo durante las pruebas.', 'Trate Addendum y Rewrite como solo con autorización de la gerencia hasta que la gerencia de TCR las apruebe para el personal.'] } },
  { id: 'payments', cat: 'money', roles: ['associate', 'para', 'management'], ev: 'source',
    title: { en: 'Time, invoices and payments', es: 'Tiempo, facturas y pagos' },
    steps: { en: ['Time entries show work. Invoices show amounts billed. Payments show money recorded. They are separate tabs: Invoices, Payments and Transactions.', 'Do not change rates, record payments or process refunds unless authorized.'],
             es: ['Los registros de tiempo muestran el trabajo. Las facturas muestran los montos cobrados. Los pagos muestran el dinero registrado. Son pestañas separadas: Invoices, Payments y Transactions.', 'No cambie tarifas, registre pagos ni procese reembolsos sin autorización.'] },
    note: { en: 'TCR has no “Initial sales payment” panel in the client file.', es: 'TCR no tiene un panel “Initial sales payment” en el archivo del cliente.' } },
  { id: 'reports', cat: 'money', roles: ['management', 'associate'], ev: 'source',
    title: { en: 'Reports', es: 'Informes' },
    steps: { en: ['Open Reports. Tabs include Overview, Unviewed Accounts, Book Whip, Pipeline, Revenue, Rep Performance, Leads, Cases, Tasks, Tax Returns, E-Signatures and FormaCorp.', 'What you see depends on your permissions.', 'Read the client file before reporting that a client was contacted.'],
             es: ['Abra Reports. Las pestañas incluyen Overview, Unviewed Accounts, Book Whip, Pipeline, Revenue, Rep Performance, Leads, Cases, Tasks, Tax Returns, E-Signatures y FormaCorp.', 'Lo que ve depende de sus permisos.', 'Lea el archivo del cliente antes de informar que se contactó a un cliente.'] } },
  { id: 'closeout', cat: 'close', roles: ['associate', 'management'], ev: 'db',
    title: { en: 'Close a case without closing the client', es: 'Cerrar un caso sin cerrar al cliente' },
    steps: { en: ['Record the outcome in the client file notes first.', 'Set the specific Case Status.', 'Review the client’s other cases, tasks, deadlines and services.', 'Change the client File Status only if appropriate and authorized.'],
             es: ['Registre primero el resultado en las notas del archivo del cliente.', 'Establezca el estado específico del caso.', 'Revise los demás casos, tareas, fechas límite y servicios del cliente.', 'Cambie el File Status del cliente solo si corresponde y está autorizado.'] },
    note: { en: 'Closing one case does not make the client inactive.', es: 'Cerrar un caso no vuelve inactivo al cliente.' } },
]

export const HELP_FAQ = [
  { q: { en: 'I wrote a note in a case. Why is it not in the client file?', es: 'Escribí una nota en un caso. ¿Por qué no está en el archivo del cliente?' }, a: { en: 'Case notes are kept separately. Write production notes in the client file → Notes.', es: 'Las notas del caso se guardan por separado. Escriba las notas de trabajo en el archivo del cliente → Notes.' } },
  { q: { en: 'I entered a deadline but it is missing somewhere else.', es: 'Ingresé una fecha límite, pero falta en otro lugar.' }, a: { en: 'The Deadlines module, the client IRS Deadline and the case IRS Deadline do not sync. Enter each one that applies.', es: 'El módulo Deadlines, el IRS Deadline del cliente y el IRS Deadline del caso no se sincronizan. Ingrese cada uno que corresponda.' } },
  { q: { en: 'Why does no exit prompt appear when I leave a client?', es: '¿Por qué no aparece un aviso al salir de un cliente?' }, a: { en: 'The Account Documentation prompt is switched off for TCR. Write your note anyway.', es: 'El aviso Account Documentation está desactivado para TCR. Escriba su nota de todos modos.' } },
  { q: { en: 'I closed a case and the client still shows Active.', es: 'Cerré un caso y el cliente sigue Activo.' }, a: { en: 'That is expected. Case status and client file status are separate.', es: 'Es lo esperado. El estado del caso y el estado del archivo del cliente son independientes.' } },
  { q: { en: 'Will I be told when a client uploads a document?', es: '¿Me avisarán cuando un cliente cargue un documento?' }, a: { en: 'No notification was found. Check the client Docs tab.', es: 'No se encontró ningún aviso. Revise la pestaña Docs del cliente.' } },
  { q: { en: 'Why is saving blocked in Log Time?', es: '¿Por qué está bloqueado el guardado en Log Time?' }, a: { en: 'Choose Copy to Notes or Time Entry Only. Copy to Notes also needs a completed description.', es: 'Elija Copy to Notes o Time Entry Only. Copy to Notes también necesita una descripción completa.' } },
]
export const HELP_VERSIONS = [
  { v: '0.1 Draft', date: '2026-12-22', en: 'First draft built from the TCR CRM source and a read-only database audit. Management approval pending.', es: 'Primer borrador creado a partir del código del CRM de TCR y una auditoría de solo lectura de la base de datos. Pendiente la aprobación de la gerencia.' },
]
export const HELP_UI = {
  title: { en: 'Training & Help Center', es: 'Centro de capacitación y ayuda' },
  draft: { en: 'Draft — pending management approval', es: 'Borrador — pendiente de aprobación de la gerencia' },
  search: { en: 'Search the help topics', es: 'Buscar en los temas de ayuda' },
  category: { en: 'Category', es: 'Categoría' }, role: { en: 'Role', es: 'Rol' }, all: { en: 'All', es: 'Todas' },
  steps: { en: 'Steps', es: 'Pasos' }, none: { en: 'No topics match your search.', es: 'Ningún tema coincide con su búsqueda.' },
  faq: { en: 'FAQ and troubleshooting', es: 'Preguntas frecuentes y solución de problemas' },
  versions: { en: 'Version history', es: 'Historial de versiones' },
  download: { en: 'Download the manual (PDF)', es: 'Descargar el manual (PDF)' },
  screenshot: { en: 'Show screenshot', es: 'Mostrar captura' }, hide: { en: 'Hide screenshot', es: 'Ocultar captura' },
  evidence: { en: 'How this was checked', es: 'Cómo se verificó' }, lang: { en: 'Language', es: 'Idioma' },
  unavailable: { en: 'Help topics for your office are not available yet.', es: 'Los temas de ayuda de su oficina aún no están disponibles.' },
}

document.addEventListener('DOMContentLoaded', () => {
    let globalLogs = [];
    let globalDocuments = new Map();
    let globalCycles = [];
    let globalFilteredCycles = [];

    const fileInput = document.getElementById('logFileInput');
    const documentList = document.getElementById('documentList');
    const rawLogBody = document.getElementById('rawLogBody');
    const statDocs = document.getElementById('statDocs');
    const statLinhas = document.getElementById('statLinhas');
    const cyclesBody = document.getElementById('cyclesBody');
    const chkFilterDivergences = document.getElementById('chkFilterDivergences');
    
    // SLA Elements
    const slaTotal = document.getElementById('slaTotal');
    const slaTotalCount = document.getElementById('slaTotalCount');
    const slaResCie = document.getElementById('slaResCie');
    const slaResCieCount = document.getElementById('slaResCieCount');
    const slaCieComp = document.getElementById('slaCieComp');
    const slaCieCompCount = document.getElementById('slaCieCompCount');
    const slaDailyBody = document.getElementById('slaDailyBody');

    // Navegação de abas
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(p => p.classList.remove('active'));
            e.target.classList.add('active');
            document.getElementById(e.target.dataset.target).classList.add('active');
        });
    });

    fileInput.addEventListener('change', function(e) {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = function(evt) {
            parseLogContent(evt.target.result);
        };
        reader.readAsText(file, 'windows-1252');
    });

    document.getElementById('btnFiltrar').addEventListener('click', applyFilters);
    
    document.getElementById('btnLimpar').addEventListener('click', () => {
        document.getElementById('filterTipoDoc').value = 'NFE';
        document.getElementById('filterChave').value = '';
        document.getElementById('filterDataInicio').value = '';
        document.getElementById('filterHoraInicio').value = '';
        document.getElementById('filterDataFim').value = '';
        document.getElementById('filterHoraFim').value = '';
        document.getElementById('filterNsuMin').value = '';
        document.getElementById('filterNsuMax').value = '';
        applyFilters();
    });

    chkFilterDivergences.addEventListener('change', () => {
        renderAuditoria(globalFilteredCycles);
    });

    function parseLogContent(content) {
        const lines = content.split('\n');
        globalLogs = [];
        globalDocuments = new Map();
        globalCycles = [];
        
        let lastEventType = "Desconhecido"; 
        let currentCycle = null;

        const regexLine = /^(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2})\.?\s*(?:-\s*|Empresa:\s*\d+\s*([a-zA-Z0-9_-]+)\s*-\s*)(.*)/;
        
        lines.forEach(line => {
            if (!line.trim()) return;

            const match = line.match(regexLine);
            if (!match) return;

            const timeStr = match[1];
            const appName = match[2] || "Sistema";
            const msg = match[3];
            
            const [datePart, timePart] = timeStr.split(' ');
            const [day, month, year] = datePart.split('/');
            const dateObj = new Date(`${year}-${month}-${day}T${timePart}`);

            globalLogs.push({ timeStr, dateObj, msg, appName, rawLine: line.trim() });

            // ----- AUDITORIA: CICLOS DO ROBÔ -----
            if (msg.includes("Iniciando consulta automatica NFE")) {
                if (currentCycle && !currentCycle.end) {
                    currentCycle.end = dateObj; 
                    globalCycles.push(currentCycle);
                }
                currentCycle = { start: dateObj, startStr: timeStr, end: null, endStr: '', docs: 0, nsuInformado: null, maxNsu: null };
            }
            
            if (currentCycle) {
                if (msg.includes("Consulta NFe Sefaz. Ultimo NSU informado:")) {
                    let matchInf = msg.match(/Ultimo NSU informado:\s*(\d+)/i);
                    let matchMax = msg.match(/MAX NSU SEFAZ:\s*(\d+)/i);
                    
                    if (matchInf && currentCycle.nsuInformado === null) {
                        currentCycle.nsuInformado = parseInt(matchInf[1], 10);
                    }
                    if (matchMax) {
                        currentCycle.maxNsu = parseInt(matchMax[1], 10);
                    }
                }
                if (msg.includes("Quantidade registros:")) {
                    let matchQtd = msg.match(/Quantidade registros:\s*(\d+)/);
                    if (matchQtd) currentCycle.docs += parseInt(matchQtd[1], 10);
                }
                if (msg.includes("Consulta finalizada.")) {
                    currentCycle.end = dateObj;
                    currentCycle.endStr = timeStr;
                    globalCycles.push(currentCycle);
                    currentCycle = null;
                }
            }

            // ----- PARSER DE DOCUMENTOS -----
            const eventKeywords = ["Resumo de NFe", "NFe Completo", "Resumo de Evento", "NFe Evento", "CTe Completo", "CTe Evento"];
            const foundEvent = eventKeywords.find(k => msg.includes(k));
            if (foundEvent) {
                lastEventType = foundEvent;
            }

            if (msg.includes("salva com sucesso") && msg.includes("NSU vinculado")) {
                const chaveMatch = msg.match(/Chave (NFE|CTE):\s*(\d{44})/);
                const nsuMatch = msg.match(/NSU vinculado:\s*(\d+)/);
                
                if (chaveMatch && nsuMatch) {
                    const tipoDoc = chaveMatch[1];
                    const chave = chaveMatch[2];
                    const nsu = parseInt(nsuMatch[1], 10);

                    registerDocumentEvent(chave, tipoDoc, dateObj, timeStr, lastEventType, nsu, msg, appName);
                    lastEventType = "Desconhecido";
                }
            }

            if (msg.includes("Ciencia da operação") || msg.includes("Ciência da operação")) {
                const chaveMatch = msg.match(/Chave:\s*(\d{44})/);
                if (chaveMatch) {
                    const chave = chaveMatch[1];
                    registerDocumentEvent(chave, "NFE", dateObj, timeStr, "Ciência da Operação", null, msg, appName);
                }
            }
        });

        statLinhas.textContent = globalLogs.length.toLocaleString('pt-BR');
        applyFilters();
    }

    function registerDocumentEvent(chave, tipoDoc, dateObj, timeStr, tipoEvento, nsu, rawMsg, appName) {
        if (!globalDocuments.has(chave)) {
            globalDocuments.set(chave, {
                chave: chave,
                tipoDoc: tipoDoc,
                eventos: [],
                nsus: []
            });
        }
        
        const doc = globalDocuments.get(chave);
        if (nsu && !doc.nsus.includes(nsu)) {
            doc.nsus.push(nsu);
        }

        doc.eventos.push({ dateObj, timeStr, tipoEvento, nsu, rawMsg, appName });
    }

    function getBadgeClass(tipoEvento) {
        if (tipoEvento.includes('Resumo')) return 'badge-Resumo';
        if (tipoEvento.includes('Completo')) return 'badge-Completo';
        if (tipoEvento.includes('Ciência') || tipoEvento.includes('Ciencia')) return 'badge-Ciência';
        if (tipoEvento.includes('Evento')) return 'badge-Evento';
        return 'badge-Outro';
    }

    function getTimelineClass(tipoEvento) {
        if (tipoEvento.includes('Resumo')) return 'resumo';
        if (tipoEvento.includes('Completo')) return 'completo';
        if (tipoEvento.includes('Ciência') || tipoEvento.includes('Ciencia')) return 'ciencia';
        return '';
    }

    function formatTimeDiff(ms) {
        if (ms < 0) return '-';
        let totalSeconds = Math.floor(ms / 1000);
        let days = Math.floor(totalSeconds / 86400);
        let hours = Math.floor((totalSeconds % 86400) / 3600);
        let mins = Math.floor((totalSeconds % 3600) / 60);
        
        let result = [];
        if (days > 0) result.push(`${days}d`);
        if (hours > 0) result.push(`${hours}h`);
        if (mins > 0 || result.length === 0) result.push(`${mins}m`);
        
        return result.length > 0 ? result.join(' ') : '0m';
    }

    function renderData(logs, docsMap) {
        documentList.innerHTML = '';
        statDocs.textContent = docsMap.size.toLocaleString('pt-BR');

        if (docsMap.size === 0) {
            documentList.innerHTML = '<p class="empty-state">Nenhum documento encontrado para os filtros atuais.</p>';
        } else {
            docsMap.forEach(doc => {
                doc.eventos.sort((a, b) => a.dateObj - b.dateObj);

                let resumoEvt = doc.eventos.find(e => e.tipoEvento.includes('Resumo'));
                let completoEvt = doc.eventos.find(e => e.tipoEvento.includes('Completo'));
                let timeDiffHtml = '';
                
                if (resumoEvt && completoEvt) {
                    let msDiff = completoEvt.dateObj - resumoEvt.dateObj;
                    if (msDiff >= 0) {
                        timeDiffHtml = `<span class="doc-time-diff">⏳ Ciclo Completo: ${formatTimeDiff(msDiff)}</span>`;
                    }
                }

                const card = document.createElement('div');
                card.className = 'doc-card';
                
                let timelineHTML = doc.eventos.map(ev => `
                    <div class="timeline-event ${getTimelineClass(ev.tipoEvento)}">
                        <div class="event-meta">
                            <span class="event-badge ${getBadgeClass(ev.tipoEvento)}">${ev.tipoEvento}</span>
                            <span class="event-badge app-badge">⚙️ ${ev.appName}</span>
                            <span class="event-time">${ev.timeStr} ${ev.nsu ? ` | NSU: ${ev.nsu}` : ''}</span>
                        </div>
                        <div class="event-detail">${ev.rawMsg}</div>
                    </div>
                `).join('');

                card.innerHTML = `
                    <div class="doc-header">
                        <span class="doc-type">${doc.tipoDoc}</span>
                        <span class="doc-key">${doc.chave}</span>
                        ${timeDiffHtml}
                    </div>
                    <div class="timeline">
                        ${timelineHTML}
                    </div>
                `;
                documentList.appendChild(card);
            });
        }

        rawLogBody.innerHTML = '';
        const maxLogsToRender = 2000; 
        const logsToRender = logs.slice(0, maxLogsToRender);
        
        let rawHtml = logsToRender.map(l => `<tr>
            <td style="white-space:nowrap; font-family: 'Fira Code', monospace; color: var(--text-muted);">${l.timeStr}</td>
            <td style="font-family: 'Fira Code', monospace; color: var(--text-main); font-size: 0.8rem;">${l.rawLine}</td>
        </tr>`).join('');
        
        if(logs.length > maxLogsToRender) {
             rawHtml += `<tr><td colspan="2" style="text-align:center; color:var(--text-muted); padding: 2rem;"><i>Exibindo as primeiras ${maxLogsToRender} linhas para evitar travamento...</i></td></tr>`;
        }
        rawLogBody.innerHTML = rawHtml;
    }

    function renderAuditoria(cycles) {
        const showOnlyDivergences = chkFilterDivergences.checked;
        let generatedRows = [];

        cycles.forEach((c, i) => {
            let duration = c.end ? formatTimeDiff(c.end - c.start) : 'Interrompido';
            let nsuInf = c.nsuInformado !== null ? c.nsuInformado : '-';
            let maxNsu = c.maxNsu !== null ? c.maxNsu : '-';
            
            let auditStatus = '<span class="status-badge status-na">N/A</span>';
            let isDivergent = false;
            let extraMsg = '';

            if (i > 0 && c.nsuInformado !== null && cycles[i-1].maxNsu !== null) {
                let prevMax = cycles[i-1].maxNsu;
                let currInf = c.nsuInformado;
                
                if (currInf === prevMax) {
                    auditStatus = '<span class="status-badge status-ok">Sincronizado</span>';
                } else if (currInf < prevMax) {
                    isDivergent = true;
                    auditStatus = `<span class="status-badge status-warning" title="Paginado / Falha de Rede">Atraso (${prevMax - currInf})</span>`;
                    extraMsg = `<div style="font-size: 0.65rem; color: #92400e; margin-top: 6px; line-height: 1.2; font-weight: 500;">Falha de comunicação/rede.<br>Lote retomado sem perda.</div>`;
                } else {
                    isDivergent = true;
                    auditStatus = `<span class="status-badge status-erro" title="Pulou NSU">Salto (${currInf - prevMax})</span>`;
                    extraMsg = `<div style="font-size: 0.65rem; color: var(--danger); margin-top: 6px; line-height: 1.2; font-weight: 600;">Quebra de sequência!<br>Possível perda de nota.</div>`;
                }
            } else if (i === 0) {
                auditStatus = '<span class="status-badge status-ok" style="background:#e0f2fe; color:#0369a1; border-color:#bae6fd;">Ciclo Inicial</span>';
            }

            if (showOnlyDivergences && !isDivergent) {
                return; 
            }

            generatedRows.push(`<tr>
                <td style="font-family: 'Fira Code', monospace; font-size:0.8rem;">${c.startStr}</td>
                <td style="font-family: 'Fira Code', monospace; font-size:0.8rem;">${c.endStr || '-'}</td>
                <td style="font-family: 'Fira Code', monospace; font-size:0.85rem; color: var(--primary);"><b>${nsuInf}</b></td>
                <td style="font-family: 'Fira Code', monospace; font-size:0.85rem; color: var(--success);"><b>${maxNsu}</b></td>
                <td style="text-align:center;"><b>${c.docs}</b></td>
                <td style="text-align: center; vertical-align: middle;">
                    ${auditStatus}
                    ${extraMsg}
                </td>
            </tr>`);
        });

        if (generatedRows.length === 0) {
            cyclesBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--text-muted); padding: 2rem;">Nenhum ciclo encontrado com os filtros atuais.</td></tr>`;
        } else {
            cyclesBody.innerHTML = generatedRows.join('');
        }
    }

    function renderSlaDashboard(docsMap) {
        let totalRC = 0, countRC = 0;
        let totalCC = 0, countCC = 0;
        let totalFull = 0, countFull = 0;

        let dailyStats = new Map(); 

        docsMap.forEach(doc => {
            if (doc.tipoDoc !== 'NFE') return;

            let eventosRobo = doc.eventos.filter(e => e.appName === 'GuaraniServicos');
            if (eventosRobo.length === 0) return;

            let resumoEvt = eventosRobo.find(e => e.tipoEvento.includes('Resumo'));
            let cienciaEvt = eventosRobo.find(e => e.tipoEvento.includes('Ciência') || e.tipoEvento.includes('Ciencia'));
            let completoEvt = eventosRobo.find(e => e.tipoEvento.includes('Completo'));

            if (resumoEvt && completoEvt) {
                let msFull = completoEvt.dateObj - resumoEvt.dateObj;
                
                if (msFull >= 0) {
                    totalFull += msFull;
                    countFull++;

                    const dateKey = completoEvt.dateObj.toLocaleDateString('pt-BR');
                    if (!dailyStats.has(dateKey)) {
                        dailyStats.set(dateKey, { totalFull: 0, countFull: 0, totalRC: 0, countRC: 0, totalCC: 0, countCC: 0, docs: [] });
                    }
                    let stat = dailyStats.get(dateKey);
                    
                    stat.totalFull += msFull;
                    stat.countFull++;
                    
                    let docEntry = { doc: doc, msFull, msRC: null, msCC: null, resumoEvt, cienciaEvt, completoEvt };

                    if (cienciaEvt) {
                        let msRC = cienciaEvt.dateObj - resumoEvt.dateObj;
                        if (msRC >= 0) {
                            totalRC += msRC;
                            countRC++;
                            stat.totalRC += msRC;
                            stat.countRC++;
                            docEntry.msRC = msRC;
                        }

                        let msCC = completoEvt.dateObj - cienciaEvt.dateObj;
                        if (msCC >= 0) {
                            totalCC += msCC;
                            countCC++;
                            stat.totalCC += msCC;
                            stat.countCC++;
                            docEntry.msCC = msCC;
                        }
                    }
                    stat.docs.push(docEntry);
                }
            }
        });

        slaTotal.textContent = countFull > 0 ? formatTimeDiff(totalFull / countFull) : '-';
        slaTotalCount.textContent = `${countFull} notas no cálculo`;

        slaResCie.textContent = countRC > 0 ? formatTimeDiff(totalRC / countRC) : '-';
        slaResCieCount.textContent = `${countRC} notas no cálculo`;

        slaCieComp.textContent = countCC > 0 ? formatTimeDiff(totalCC / countCC) : '-';
        slaCieCompCount.textContent = `${countCC} notas no cálculo`;

        let dailyHtml = '';
        if (dailyStats.size === 0) {
            dailyHtml = '<tr><td colspan="5" style="text-align: center; color: var(--text-muted);">Não há dados de SLA concluídos para os filtros atuais.</td></tr>';
        } else {
            let sortedKeys = Array.from(dailyStats.keys()).sort((a, b) => {
                let [d1, m1, y1] = a.split('/');
                let [d2, m2, y2] = b.split('/');
                return new Date(`${y1}-${m1}-${d1}`) - new Date(`${y2}-${m2}-${d2}`);
            });

            dailyHtml = sortedKeys.map((key, index) => {
                let s = dailyStats.get(key);
                let avgFull = formatTimeDiff(s.totalFull / s.countFull);
                let avgRC = s.countRC > 0 ? formatTimeDiff(s.totalRC / s.countRC) : '-';
                let avgCC = s.countCC > 0 ? formatTimeDiff(s.totalCC / s.countCC) : '-';

                let detailsHtml = s.docs.map(d => {
                    let doc = d.doc;
                    let msFullTxt = formatTimeDiff(d.msFull);
                    let msRCTxt = d.msRC !== null ? formatTimeDiff(d.msRC) : '-';
                    let msCCTxt = d.msCC !== null ? formatTimeDiff(d.msCC) : '-';

                    let appRes = d.resumoEvt ? d.resumoEvt.appName : '';
                    let appCie = d.cienciaEvt ? d.cienciaEvt.appName : '';
                    let appComp = d.completoEvt ? d.completoEvt.appName : '';

                    let tRes = d.resumoEvt ? d.resumoEvt.timeStr.split(' ')[1] : '--:--:--';
                    let tagResumo = d.resumoEvt 
                        ? `<div class="mini-tag mt-resumo"><span class="lbl">RESUMO DE NFE</span> <span class="time">${tRes}</span> <span class="app-micro">⚙️ ${appRes}</span></div>` 
                        : `<div class="mini-tag mt-vazio"><span class="lbl">RESUMO DE NFE</span> <span class="time">--:--:--</span></div>`;
                    
                    let tCie = d.cienciaEvt ? d.cienciaEvt.timeStr.split(' ')[1] : '--:--:--';
                    let tagCiencia = d.cienciaEvt 
                        ? `<div class="mini-tag mt-ciencia"><span class="lbl">CIÊNCIA OPERAÇÃO</span> <span class="time">${tCie}</span> <span class="app-micro">⚙️ ${appCie}</span></div>` 
                        : `<div class="mini-tag mt-vazio"><span class="lbl">CIÊNCIA OPERAÇÃO</span> <span class="time">--:--:--</span></div>`;
                    
                    let tComp = d.completoEvt ? d.completoEvt.timeStr.split(' ')[1] : '--:--:--';
                    let tagCompleto = d.completoEvt 
                        ? `<div class="mini-tag mt-completa"><span class="lbl">NFE COMPLETA</span> <span class="time">${tComp}</span> <span class="app-micro">⚙️ ${appComp}</span></div>` 
                        : `<div class="mini-tag mt-vazio"><span class="lbl">NFE COMPLETA</span> <span class="time">--:--:--</span></div>`;

                    return `
                        <div class="sla-doc-item">
                            <div class="sla-doc-row1">
                                <div class="sla-doc-keybox">
                                    <span class="doc-type-small">${doc.tipoDoc}</span>
                                    <span class="doc-key-small">${doc.chave}</span>
                                </div>
                                <div class="sla-doc-stats">
                                    <div class="stat-pill"><span class="stat-lbl">Resumo ➔ Ciência:</span> <span class="stat-val">${msRCTxt}</span></div>
                                    <div class="stat-pill"><span class="stat-lbl">Ciência ➔ Completa:</span> <span class="stat-val">${msCCTxt}</span></div>
                                    <div class="stat-pill highlight"><span class="stat-lbl">Tempo Total:</span> <span class="stat-val">⏳ ${msFullTxt}</span></div>
                                </div>
                            </div>
                            <div class="sla-doc-row2">
                                <div class="timeline-step">${tagResumo}</div>
                                <div class="mt-arrow-container"><span class="mt-arrow">➔</span></div>
                                <div class="timeline-step">${tagCiencia}</div>
                                <div class="mt-arrow-container"><span class="mt-arrow">➔</span></div>
                                <div class="timeline-step">${tagCompleto}</div>
                            </div>
                        </div>
                    `;
                }).join('');

                return `
                    <tr class="sla-row" data-target="details-${index}">
                        <td><span class="toggle-icon">+</span> <b style="font-family: 'Inter', sans-serif; font-size: 0.95rem;">${key}</b></td>
                        <td style="text-align: center;">${s.countFull} notas</td>
                        <td style="text-align: center;"><b style="color: var(--primary);">${avgFull}</b></td>
                        <td style="text-align: center;">${avgRC}</td>
                        <td style="text-align: center;">${avgCC}</td>
                    </tr>
                    <tr id="details-${index}" class="sla-details-row" style="display: none;">
                        <td colspan="5" class="expanded-cell">
                            <div class="expanded-scroll-area">
                                ${detailsHtml}
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }
        slaDailyBody.innerHTML = dailyHtml;

        document.querySelectorAll('.sla-row').forEach(row => {
            row.addEventListener('click', function() {
                let targetId = this.getAttribute('data-target');
                let targetRow = document.getElementById(targetId);
                let icon = this.querySelector('.toggle-icon');
                
                if (targetRow.style.display === 'none') {
                    targetRow.style.display = 'table-row';
                    icon.textContent = '−';
                    icon.classList.add('open');
                    this.classList.add('active-expanded');
                } else {
                    targetRow.style.display = 'none';
                    icon.textContent = '+';
                    icon.classList.remove('open');
                    this.classList.remove('active-expanded');
                }
            });
        });
    }

    function applyFilters() {
        const fTipoDoc = document.getElementById('filterTipoDoc').value;
        const fChave = document.getElementById('filterChave').value.trim();
        
        const fDataInicio = document.getElementById('filterDataInicio').value;
        const fHoraInicio = document.getElementById('filterHoraInicio').value;
        const startStr = fDataInicio ? `${fDataInicio}T${fHoraInicio || '00:00'}:00` : null;
        
        const fDataFim = document.getElementById('filterDataFim').value;
        const fHoraFim = document.getElementById('filterHoraFim').value;
        const endStr = fDataFim ? `${fDataFim}T${fHoraFim || '23:59'}:59` : null;

        const fNsuMin = parseInt(document.getElementById('filterNsuMin').value);
        const fNsuMax = parseInt(document.getElementById('filterNsuMax').value);

        const startDate = startStr ? new Date(startStr) : null;
        const endDate = endStr ? new Date(endStr) : null;

        const filteredLogs = globalLogs.filter(log => {
            if (fChave && !log.msg.includes(fChave)) return false;
            if (startDate && log.dateObj < startDate) return false;
            if (endDate && log.dateObj > endDate) return false;
            
            if (fTipoDoc === 'NFE' && log.msg.toUpperCase().includes('CTE')) return false;
            if (fTipoDoc === 'CTE' && log.msg.toUpperCase().includes('NFE')) return false;

            return true;
        });

        const filteredDocs = new Map();
        globalDocuments.forEach((doc, key) => {
            if (fTipoDoc !== 'TODOS' && doc.tipoDoc !== fTipoDoc) return;
            if (fChave && !key.includes(fChave)) return;
            
            if (!isNaN(fNsuMin) || !isNaN(fNsuMax)) {
                const hasValidNsu = doc.nsus.some(nsu => {
                    const minOk = isNaN(fNsuMin) || nsu >= fNsuMin;
                    const maxOk = isNaN(fNsuMax) || nsu <= fNsuMax;
                    return minOk && maxOk;
                });
                if (!hasValidNsu) return;
            }

            if (startDate || endDate) {
                const hasValidDate = doc.eventos.some(ev => {
                    const startOk = !startDate || ev.dateObj >= startDate;
                    const endOk = !endDate || ev.dateObj <= endDate;
                    return startOk && endOk;
                });
                if (!hasValidDate) return;
            }

            filteredDocs.set(key, doc);
        });

        globalFilteredCycles = globalCycles.filter(c => {
            if (startDate && c.start < startDate) return false;
            if (endDate && c.start > endDate) return false;
            return true;
        });

        renderData(filteredLogs, filteredDocs);
        renderSlaDashboard(filteredDocs);
        renderAuditoria(globalFilteredCycles);
    }
});
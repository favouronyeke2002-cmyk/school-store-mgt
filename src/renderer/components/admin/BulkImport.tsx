import React, { useMemo, useState, useRef } from 'react';
import * as XLSX from 'xlsx';
import { Upload, Download, CheckCircle, XCircle, FileText } from 'lucide-react';
import { studentAPI, inventoryAPI } from '../../lib/api';

type ImportType = 'students' | 'inventory';

const fmt = (n: number) => `₦${(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;

const STUDENT_TEMPLATE = `student_id,name,class,fees_owed,parent_name,parent_phone\n,John Doe,JSS1A,15000,,\n,Jane Smith,JSS2B,0,,`;
const INVENTORY_TEMPLATE = `item_name,barcode,cost_price,selling_price,stock_quantity\nExercise Book 80pg,1234567890099,50,120,200\nBallpoint Pen Blue,1234567890100,20,50,100`;

/**
 * Converts a raw barcode cell value (possibly a JS number or an Excel
 * scientific-notation string like "1.23E+12") into a plain integer string.
 */
function normalizeBarcode(raw: any): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number') {
    // XLSX returns numeric cells as JS numbers — convert directly to avoid
    // float-to-string producing scientific notation for large values.
    return String(Math.round(raw));
  }
  const s = String(raw).trim();
  if (!s) return null;
  // Detect scientific notation strings: "1.23E+12", "1.23e+12", "1E+13", etc.
  if (/[Ee][+\-]?\d+/.test(s)) {
    try {
      return String(BigInt(Math.round(parseFloat(s))));
    } catch {
      return String(Math.round(parseFloat(s)));
    }
  }
  return s;
}

function normalizeHeader(header: any): string {
  return String(header || '').replace(/^\uFEFF/, '').toLowerCase().trim().replace(/\s+/g, '_');
}

function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function getPhoneCellValue(
  worksheet: XLSX.WorkSheet | undefined,
  rowIndex: number,
  columnIndex: number,
  raw: unknown,
): string {
  if (typeof raw === 'string') return raw.trim();
  if (raw === undefined || raw === null) return '';
  if (!worksheet) return String(raw).trim();
  const address = XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex });
  const cell = worksheet[address];
  const formatted = cell ? XLSX.utils.format_cell(cell) : String(raw);
  return String(/[Ee][+-]?\d+/.test(formatted) ? raw : formatted).trim();
}

function parseFile(file: File, type: ImportType): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target?.result as ArrayBuffer);
        const isCsv = file.name.toLowerCase().endsWith('.csv');
        const wb = isCsv ? null : XLSX.read(data, { type: 'array' });
        const ws = wb ? wb.Sheets[wb.SheetNames[0]] : undefined;
        const rows: any[][] = isCsv
          ? parseCsvText(new TextDecoder().decode(data))
          : XLSX.utils.sheet_to_json(ws!, { header: 1 });

        if (rows.length < 2) throw new Error('File must have a header row and at least one data row');

        const headers = (rows[0] as any[]).map(normalizeHeader);
        const parsed: any[] = [];

        for (let i = 1; i < rows.length; i++) {
          const row = rows[i] as any[];
          if (!row.some((cell) => cell !== '' && cell !== undefined && cell !== null)) continue; // skip empty rows
          const obj: any = {};
          headers.forEach((h, idx) => {
            const raw = row[idx];
            const val = raw !== undefined && raw !== null ? String(raw).trim() : '';

            if (type === 'students') {
              if (h === 'student_id' || h === 'id') {
                // Empty or old STU- IDs → strip so api auto-generates OIS-XXX
                if (!val || val.toUpperCase().startsWith('STU-')) {
                  obj.student_id = '';
                } else if (val.toUpperCase().startsWith('OIS-')) {
                  obj.student_id = val.trim();
                } else {
                  // Bare number → format as OIS-XXX
                  obj.student_id = `OIS-${val.trim().padStart(3, '0')}`;
                }
              }
              if (h === 'name') obj.name = val.trim();
              if (h === 'class' || h === 'student_class') obj.student_class = val.trim();
              if (h === 'fees' || h === 'fees_owed') obj.fees_owed = parseFloat(val) || 0;
              if (['parent_name', 'guardian_name', 'guardian'].includes(h))
                obj.parent_name = val;
              if (['parent_phone', 'phone', 'guardian_phone'].includes(h))
                obj.parent_phone = getPhoneCellValue(ws, i, idx, raw);
            } else {
              if (h === 'item_name' || h === 'name') obj.item_name = val.trim();
              if (h === 'barcode') obj.barcode = normalizeBarcode(raw);
              if (h === 'cost_price' || h === 'cost') obj.cost_price = parseFloat(val) || 0;
              if (h === 'selling_price' || h === 'price' || h === 'sell_price') obj.selling_price = parseFloat(val) || 0;
              if (h === 'stock_quantity' || h === 'stock' || h === 'quantity' || h === 'qty') obj.stock_quantity = parseInt(val) || 0;
            }
          });

          // Also retain identified students with parent data for contact-only updates.
          if (
            type === 'students' &&
            ((obj.name && obj.student_class) ||
              (obj.student_id && (obj.parent_name?.trim() || obj.parent_phone?.trim())))
          ) parsed.push(obj);
          else if (type === 'inventory' && obj.item_name) parsed.push(obj);
        }

        resolve(parsed);
      } catch (err: any) {
        reject(new Error(err.message || 'Failed to parse file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsArrayBuffer(file);
  });
}

const BulkImport: React.FC = () => {
  const [type, setType] = useState<ImportType>('students');
  const [parentOnly, setParentOnly] = useState(false);
  const [preview, setPreview] = useState<any[]>([]);
  const [parseError, setParseError] = useState('');
  const [result, setResult] = useState<{ success: boolean; count?: number; error?: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportingExisting, setExportingExisting] = useState(false);
  const [fileName, setFileName] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setResult(null);
    setPreview([]);
    setFileName(file.name);
    try {
      const rows = await parseFile(file, type);
      if (rows.length === 0) setParseError('No valid rows found. Check your file matches the template format.');
      else setPreview(rows);
    } catch (err: any) {
      setParseError(err.message);
    }
  };

  const importRows = useMemo(() => {
    if (type !== 'students') return preview;
    if (parentOnly) {
      return preview.filter(
        (row) =>
          row.student_id &&
          (String(row.parent_name || '').trim() ||
            String(row.parent_phone || '').trim()),
      );
    }
    return preview.filter((row) => row.name && row.student_class);
  }, [parentOnly, preview, type]);

  const doImport = async () => {
    if (importRows.length === 0) return;
    setLoading(true);
    setResult(null);
    try {
      const res = type === 'students'
        ? await studentAPI.bulkImport(
            parentOnly
              ? importRows.map(({ student_id, parent_name, parent_phone }) => ({
                  student_id,
                  parent_name,
                  parent_phone,
                }))
              : importRows,
            parentOnly ? { parentOnly: true } : undefined,
          )
        : await inventoryAPI.bulkImport(importRows);
      setResult(res);
      if (res.success) { setPreview([]); setFileName(''); if (fileInput.current) fileInput.current.value = ''; }
    } catch (err: any) {
      setResult({ success: false, error: err?.message || 'Import failed.' });
    } finally {
      setLoading(false);
    }
  };

  const clearAll = () => { setPreview([]); setParseError(''); setResult(null); setFileName(''); if (fileInput.current) fileInput.current.value = ''; };

  const downloadTemplate = () => {
    const csv = type === 'students' ? STUDENT_TEMPLATE : INVENTORY_TEMPLATE;
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${type}_import_template.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const downloadExistingStudents = async () => {
    setExportingExisting(true);
    setParseError('');
    try {
      const students = await studentAPI.getAllUnpaginated();
      const worksheet = XLSX.utils.aoa_to_sheet([
        ['student_id', 'name', 'class', 'fees_owed', 'parent_name', 'parent_phone'],
        ...students.map((student: any) => [
          student.student_id || '',
          student.name || '',
          student.student_class || '',
          Number(student.current_fees_owed) || 0,
          student.parent_name || '',
          student.parent_phone || '',
        ]),
      ]);
      const csv = XLSX.utils.sheet_to_csv(worksheet);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'existing_students_parent_contacts.csv';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error: any) {
      console.error('Failed to export existing students:', error);
      setParseError(error?.message || 'Could not download existing students.');
    } finally {
      setExportingExisting(false);
    }
  };

  const siblingGroups = useMemo(() => {
    const groups = new Map<string, number[]>();
    importRows.forEach((row, index) => {
      const phone = String(row.parent_phone || '').trim().replace(/[^\d+]/g, '');
      const name = String(row.parent_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (phone) {
        const key = `phone:${phone}`;
        groups.set(key, [...(groups.get(key) || []), index]);
      }
      if (name) {
        const key = `name:${name}`;
        groups.set(key, [...(groups.get(key) || []), index]);
      }
    });
    const rowLabels = new Map<number, string[]>();
    const detectedGroups: { type: 'phone' | 'name'; size: number }[] = [];
    for (const [key, indexes] of groups) {
      if (indexes.length < 2) continue;
      const type = key.startsWith('phone:') ? 'phone' : 'name';
      detectedGroups.push({ type, size: indexes.length });
      for (const index of indexes) {
        rowLabels.set(index, [...(rowLabels.get(index) || []), type]);
      }
    }
    return { rowLabels, detectedGroups };
  }, [importRows]);

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-extrabold text-gray-900">Bulk Import</h1>
        <p className="text-gray-400 text-sm mt-0.5">Upload a CSV or Excel file to add/update students or inventory in bulk</p>
      </div>

      {/* Type Selector */}
      <div className="flex gap-2 bg-gray-100 p-1 rounded-xl w-fit">
        {(['students', 'inventory'] as const).map((t) => (
          <button key={t} onClick={() => { setType(t); setParentOnly(false); clearAll(); }} className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all capitalize ${type === t ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500 hover:text-gray-700'}`}>
            {t}
          </button>
        ))}
      </div>

      {type === 'students' && (
        <fieldset className="bg-white rounded-xl border border-gray-200 shadow-sm p-4">
          <legend className="px-1 text-sm font-semibold text-gray-700">Student import mode</legend>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className={`flex flex-1 items-start gap-2 rounded-lg border p-3 text-sm cursor-pointer ${!parentOnly ? 'border-primary-300 bg-primary-50' : 'border-gray-200'}`}>
              <input type="radio" name="student-import-mode" checked={!parentOnly} onChange={() => setParentOnly(false)} />
              <span><strong>Full Student Import</strong><span className="block text-xs text-gray-500">Adds or updates student details and fees.</span></span>
            </label>
            <label className={`flex flex-1 items-start gap-2 rounded-lg border p-3 text-sm cursor-pointer ${parentOnly ? 'border-primary-300 bg-primary-50' : 'border-gray-200'}`}>
              <input type="radio" name="student-import-mode" checked={parentOnly} onChange={() => setParentOnly(true)} />
              <span><strong>Update Parent Contacts Only (Existing Student IDs)</strong><span className="block text-xs text-gray-500">Updates parent name and/or phone without changing student details or fees.</span></span>
            </label>
          </div>
        </fieldset>
      )}

      {/* Template Download */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-bold text-gray-900 mb-1">Step 1: Download Template</h2>
            <p className="text-sm text-gray-500">Use this template to format your data. Required columns are shown below.</p>
            <pre className="mt-2 bg-gray-50 rounded-lg px-3 py-2 text-xs font-mono text-gray-600 overflow-x-auto">{type === 'students' ? STUDENT_TEMPLATE : INVENTORY_TEMPLATE}</pre>
          </div>
          <div className="flex shrink-0 flex-col gap-2">
            <button onClick={downloadTemplate} className="flex items-center gap-2 px-3 py-2 bg-gray-100 rounded-lg text-sm font-medium hover:bg-gray-200">
              <Download className="w-4 h-4" /> Template
            </button>
            {type === 'students' && (
              <button
                onClick={downloadExistingStudents}
                disabled={exportingExisting}
                className="flex items-center gap-2 px-3 py-2 bg-primary-50 text-primary-700 rounded-lg text-sm font-medium hover:bg-primary-100 disabled:opacity-50"
              >
                <Download className="w-4 h-4" /> {exportingExisting ? 'Preparing…' : 'Download Existing Students'}
              </button>
            )}
          </div>
        </div>
        {type === 'students' && (
          <div className="mt-3 text-xs text-gray-400 bg-gray-50 rounded-lg p-3 space-y-1">
            <div><strong>student_id</strong>: Optional — leave blank to auto-assign OIS-001, OIS-002… in sequence. Old STU- IDs are also stripped and auto-replaced.</div>
            <div><strong>name</strong>: Required, student's full name</div>
            <div><strong>class</strong>: Required, e.g. JSS1A, SS2B</div>
            <div><strong>fees_owed</strong>: Optional, numeric amount e.g. 15000</div>
            <div><strong>parent_name</strong>: Optional — also accepts parent name, guardian_name, or guardian</div>
            <div><strong>parent_phone</strong>: Optional text — also accepts parent phone, phone, or guardian_phone. Format the column as text in Excel to preserve leading zeros.</div>
          </div>
        )}
        {type === 'inventory' && (
          <div className="mt-3 text-xs text-gray-400 bg-gray-50 rounded-lg p-3 space-y-1">
            <div><strong>item_name</strong>: Required, product name</div>
            <div><strong>barcode</strong>: Optional — leave blank or let Excel corrupt it; a random 12-digit barcode is auto-assigned on import</div>
            <div><strong>cost_price</strong>: Required, purchase cost e.g. 50</div>
            <div><strong>selling_price</strong>: Required, selling price e.g. 120</div>
            <div><strong>stock_quantity</strong>: Optional, initial stock count</div>
          </div>
        )}
      </div>

      {/* File Upload */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="font-bold text-gray-900 mb-3">Step 2: Upload File</h2>
        <label className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-8 cursor-pointer transition-colors ${fileName ? 'border-primary-300 bg-primary-50' : 'border-gray-200 hover:border-primary-300 hover:bg-gray-50'}`}>
          <input ref={fileInput} type="file" accept=".csv,.xlsx,.xls" onChange={handleFile} className="hidden" />
          <Upload className={`w-10 h-10 mb-3 ${fileName ? 'text-primary-500' : 'text-gray-300'}`} />
          {fileName ? (
            <div className="text-center">
              <div className="font-semibold text-primary-700 flex items-center gap-1"><FileText className="w-4 h-4" />{fileName}</div>
              <div className="text-sm text-gray-500 mt-1">Click to change file</div>
            </div>
          ) : (
            <div className="text-center">
              <div className="font-medium text-gray-600">Click to upload CSV or Excel</div>
              <div className="text-sm text-gray-400 mt-1">.csv, .xlsx, .xls supported</div>
            </div>
          )}
        </label>
        {parseError && (
          <div className="mt-3 flex items-start gap-2 bg-danger-50 border border-danger-200 rounded-lg px-4 py-3 text-sm text-danger-700">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" /> {parseError}
          </div>
        )}
      </div>

      {/* Preview */}
      {preview.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b flex items-center justify-between">
            <h2 className="font-bold text-gray-900">Step 3: Preview ({importRows.length} rows ready to import{parentOnly && type === 'students' ? ` with parent updates` : ''})</h2>
            <button onClick={clearAll} className="text-sm text-danger-500 hover:text-danger-700">Clear</button>
          </div>
          {parentOnly && type === 'students' && (
            <div className="border-b border-blue-100 bg-blue-50 px-5 py-3 text-sm text-blue-800">
              {importRows.length} of {preview.length} rows have a student ID and at least one parent contact to update. Other rows will be skipped.
            </div>
          )}
          <div className="overflow-x-auto max-h-72">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">#</th>
                  {type === 'students' ? (
                    <>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Student ID</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Name</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Class</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase">Fees Owed</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Parent Name</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Parent Phone</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Sibling Group</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Item Name</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase">Cost</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase">Selling</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase">Stock</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Barcode</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {importRows.slice(0, 50).map((row, i) => (
                  <tr key={i} className="border-t hover:bg-gray-50">
                    <td className="px-3 py-2 text-gray-400 text-xs">{i + 1}</td>
                    {type === 'students' ? (
                      <>
                        <td className="px-3 py-2 font-mono text-xs text-gray-600">{row.student_id || <span className="text-gray-300 italic">auto</span>}</td>
                        <td className="px-3 py-2 font-medium">{row.name}</td>
                        <td className="px-3 py-2"><span className="bg-gray-100 text-gray-600 px-2 py-0.5 rounded text-xs">{row.student_class}</span></td>
                        <td className="px-3 py-2 text-right">{fmt(row.fees_owed || 0)}</td>
                        <td className="px-3 py-2">{row.parent_name || <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2 font-mono text-xs">{row.parent_phone || <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2">
                          {(siblingGroups.rowLabels.get(i) || []).map((groupType) => (
                            <span key={groupType} title={`Multiple rows share this parent ${groupType}`} className="mr-1 inline-flex rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                              Shared parent {groupType}
                            </span>
                          ))}
                          {!siblingGroups.rowLabels.has(i) && <span className="text-gray-300">—</span>}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-2 font-medium">{row.item_name}</td>
                        <td className="px-3 py-2 text-right">{fmt(row.cost_price || 0)}</td>
                        <td className="px-3 py-2 text-right text-primary-600 font-semibold">{fmt(row.selling_price || 0)}</td>
                        <td className="px-3 py-2 text-right">{row.stock_quantity || 0}</td>
                        <td className="px-3 py-2 font-mono text-xs text-gray-400">{row.barcode || '—'}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {type === 'students' && siblingGroups.detectedGroups.length > 0 && (
              <div className="border-t border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800">
                <strong>Sibling groups detected:</strong>{' '}
                {siblingGroups.detectedGroups.map((group) => `${group.size} rows share the same parent ${group.type}`).join('; ')}.
                Shared parent contacts are allowed and won’t block import.
              </div>
            )}
            {importRows.length > 50 && <div className="text-center text-gray-400 text-sm py-3">Showing first 50 of {importRows.length} rows</div>}
          </div>
          <div className="px-5 py-4 bg-gray-50 border-t">
            <button onClick={doImport} disabled={loading || importRows.length === 0} className="w-full py-3 bg-success-600 text-white rounded-xl font-bold hover:bg-success-700 disabled:opacity-50 text-base">
              {loading ? 'Importing…' : parentOnly && type === 'students' ? `Update ${importRows.length} Parent Contacts` : `Import ${importRows.length} ${type === 'students' ? 'Students' : 'Inventory Items'}`}
            </button>
          </div>
        </div>
      )}

      {/* Result */}
      {result && (
        <div className={`bg-white rounded-xl border shadow-sm p-6 text-center ${result.success ? 'border-success-200' : 'border-danger-200'}`}>
          {result.success ? (
            <>
              <CheckCircle className="w-12 h-12 text-success-500 mx-auto mb-3" />
              <h3 className="text-lg font-bold text-success-700">Import Successful!</h3>
              <p className="text-success-600 mt-1">{result.count} records imported or updated.</p>
            </>
          ) : (
            <>
              <XCircle className="w-12 h-12 text-danger-500 mx-auto mb-3" />
              <h3 className="text-lg font-bold text-danger-700">Import Failed</h3>
              <p className="text-danger-600 mt-1 text-sm">{result.error}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default BulkImport;

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Pencil,
  Search,
  Users,
  UsersRound,
  Wallet,
  X,
} from "lucide-react";
import { applicantAPI, studentAPI } from "../../lib/api";

type DirectoryRecord = {
  key: string;
  type: "student" | "applicant";
  id: string | number;
  name: string;
  studentId: string | null;
  className: string;
  studentStatus: "Day" | "Boarding";
  parentName: string | null;
  parentPhone: string | null;
  currentFeesOwed: number;
  admissionType?: "Returning" | "New";
  departmentStream?: string | null;
};

type ParentEntry = {
  key: string;
  parentName: string | null;
  parentPhone: string | null;
  records: DirectoryRecord[];
};

type QuickFilter = "all" | "missing" | "owing";

const formatCurrency = (amount: number) =>
  `₦${amount.toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const normalizePhone = (phone: string) => phone.trim().toLowerCase();

const ParentManagement: React.FC<{
  onNavigate?: (view: string, studentId?: string) => void;
}> = ({ onNavigate }) => {
  const [records, setRecords] = useState<DirectoryRecord[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [selectedClass, setSelectedClass] = useState("all");
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copiedPhone, setCopiedPhone] = useState("");
  const [editingEntry, setEditingEntry] = useState<ParentEntry | null>(null);
  const [editingRecordKey, setEditingRecordKey] = useState("");
  const [parentName, setParentName] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [students, applicants] = await Promise.all([
        studentAPI.getAllUnpaginated(),
        applicantAPI.getAll(),
      ]);
      const studentRecords: DirectoryRecord[] = students.map(
        (student: any) => ({
          key: `student:${student.student_id}`,
          type: "student",
          id: student.student_id,
          name:
            student.name ||
            `${student.first_name || ""} ${student.last_name || ""}`.trim(),
          studentId: student.student_id || null,
          className: student.student_class || "",
          studentStatus:
            student.student_status === "Boarding" ? "Boarding" : "Day",
          parentName: student.parent_name || null,
          parentPhone: student.parent_phone || null,
          currentFeesOwed: Number(student.current_fees_owed) || 0,
          admissionType: student.admission_type,
          departmentStream: student.department_stream,
        }),
      );
      const applicantRecords: DirectoryRecord[] = applicants
        .filter((applicant: any) => applicant.status !== "enrolled")
        .map((applicant: any) => ({
          key: `applicant:${applicant.id}`,
          type: "applicant",
          id: applicant.id,
          name:
            applicant.full_name ||
            `${applicant.first_name || ""} ${applicant.last_name || ""}`.trim(),
          studentId: null,
          className: applicant.proposed_class || "",
          studentStatus:
            applicant.student_status === "Boarding" ? "Boarding" : "Day",
          parentName: applicant.parent_name || null,
          parentPhone: applicant.parent_phone || null,
          currentFeesOwed: 0,
        }));
      setRecords([...studentRecords, ...applicantRecords]);
    } catch (loadError) {
      console.error("Failed to load parent and guardian directory:", loadError);
      setError("Could not load parents and guardians. Please try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    studentAPI
      .getClasses()
      .then(setClasses)
      .catch((classError) => {
        console.error("Failed to load school classes:", classError);
        setError("Could not load school classes.");
      });
  }, [load]);

  const entries = useMemo(() => {
    const grouped = new Map<string, ParentEntry>();
    for (const record of records) {
      const phone = record.parentPhone?.trim() || "";
      const key = phone
        ? `phone:${normalizePhone(phone)}`
        : `record:${record.key}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.records.push(record);
        if (!existing.parentName && record.parentName)
          existing.parentName = record.parentName;
        if (!existing.parentPhone && record.parentPhone)
          existing.parentPhone = record.parentPhone;
      } else {
        grouped.set(key, {
          key,
          parentName: record.parentName,
          parentPhone: record.parentPhone,
          records: [record],
        });
      }
    }
    return Array.from(grouped.values());
  }, [records]);

  const visibleEntries = useMemo(() => {
    const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter((entry) => {
      if (
        selectedClass !== "all" &&
        !entry.records.some((record) => record.className === selectedClass)
      )
        return false;
      const missingContact = !entry.parentName && !entry.parentPhone;
      const owing = entry.records.some((record) => record.currentFeesOwed > 0);
      if (quickFilter === "missing" && !missingContact) return false;
      if (quickFilter === "owing" && !owing) return false;
      if (tokens.length === 0) return true;
      const searchableText = [
        entry.parentName,
        entry.parentPhone,
        ...entry.records.flatMap((record) => [record.name, record.studentId]),
      ]
        .filter(Boolean)
        .map((value) => String(value).toLowerCase())
        .join(" ");
      return tokens.every((token) => searchableText.includes(token));
    });
  }, [entries, search, selectedClass, quickFilter]);

  const totalRecords = entries.length;
  const parentsRecorded = entries.filter(
    (entry) => entry.parentName || entry.parentPhone,
  ).length;
  const missingContact = entries.filter(
    (entry) => !entry.parentName && !entry.parentPhone,
  ).length;
  const outstandingParents = entries.filter((entry) =>
    entry.records.some((record) => record.currentFeesOwed > 0),
  ).length;

  const openEdit = (entry: ParentEntry) => {
    const record = entry.records[0];
    setEditingEntry(entry);
    setEditingRecordKey(record.key);
    setParentName(record.parentName || "");
    setParentPhone(record.parentPhone || "");
    setSaveError("");
  };

  const selectEditRecord = (recordKey: string) => {
    if (!editingEntry) return;
    const record = editingEntry.records.find((item) => item.key === recordKey);
    if (!record) return;
    setEditingRecordKey(record.key);
    setParentName(record.parentName || "");
    setParentPhone(record.parentPhone || "");
    setSaveError("");
  };

  const saveContact = async (event: React.FormEvent) => {
    event.preventDefault();
    const record = editingEntry?.records.find(
      (item) => item.key === editingRecordKey,
    );
    if (!record) return;
    setSaving(true);
    setSaveError("");
    try {
      if (record.type === "student") {
        const result = await studentAPI.update(
          String(record.id),
          {
            name: record.name,
            studentClass: record.className,
            admissionType: record.admissionType || "Returning",
            studentStatus: record.studentStatus,
            departmentStream: record.departmentStream ?? null,
            parentName,
            parentPhone,
          },
          { syncFees: false },
        );
        if (result && "success" in result && !result.success)
          throw new Error(result.error || "Unable to update student contact.");
      } else {
        const result = await applicantAPI.update(Number(record.id), {
          parentName,
          parentPhone,
        });
        if (!result.success)
          throw new Error(
            result.error || "Unable to update applicant contact.",
          );
      }
      setEditingEntry(null);
      await load();
    } catch (saveError) {
      console.error("Failed to update parent contact:", saveError);
      setSaveError(
        saveError instanceof Error
          ? saveError.message
          : "Unable to update contact information.",
      );
    } finally {
      setSaving(false);
    }
  };

  const copyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhone(phone);
      window.setTimeout(() => setCopiedPhone(""), 1600);
    } catch (copyError) {
      console.error("Failed to copy parent phone number:", copyError);
      setError("Could not copy the phone number to the clipboard.");
    }
  };

  const filterOptions: { key: QuickFilter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "missing", label: "Missing Contact" },
    { key: "owing", label: "Owing Fees" },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Parents / Guardians</h2>
        <p className="mt-1 text-sm text-gray-500">
          Parent and guardian contacts linked to students and applicants.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          {
            label: "Total Records",
            value: totalRecords,
            icon: UsersRound,
            color: "text-primary-600 bg-primary-50",
          },
          {
            label: "Parents Recorded",
            value: parentsRecorded,
            icon: Users,
            color: "text-blue-600 bg-blue-50",
          },
          {
            label: "Missing Contact Info",
            value: missingContact,
            icon: AlertCircle,
            color: "text-amber-600 bg-amber-50",
          },
          {
            label: "Parents with Outstanding Fees",
            value: outstandingParents,
            icon: Wallet,
            color: "text-red-600 bg-red-50",
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-gray-500">
                  {item.label}
                </span>
                <span className={`rounded-lg p-2 ${item.color}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-2 text-2xl font-bold text-gray-900">
                {item.value}
              </div>
            </div>
          );
        })}
      </div>

      <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <label className="relative min-w-0 flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full rounded-lg border border-gray-200 py-2.5 pl-9 pr-3 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
              placeholder="Search parent, phone, student/applicant, or ID..."
              aria-label="Search parents and guardians"
            />
          </label>
          <select
            value={selectedClass}
            onChange={(event) => setSelectedClass(event.target.value)}
            className="rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-700 focus:border-primary-400 focus:outline-none"
            aria-label="Filter by class"
          >
            <option value="all">All Classes</option>
            {classes.map((className) => (
              <option key={className} value={className}>
                {className}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {filterOptions.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setQuickFilter(option.key)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                quickFilter === option.key
                  ? "bg-primary-600 text-white"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="font-semibold underline"
          >
            Retry
          </button>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[850px] text-sm">
            <thead className="bg-gray-50">
              <tr>
                {[
                  "Parent / Guardian",
                  "Linked Student(s)",
                  "Total Fees Owed",
                  "Actions",
                ].map((heading) => (
                  <th
                    key={heading}
                    className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-gray-500"
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-gray-400">
                    Loading parents and guardians...
                  </td>
                </tr>
              ) : visibleEntries.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-gray-400">
                    No matching parent or guardian records.
                  </td>
                </tr>
              ) : (
                visibleEntries.map((entry) => {
                  const totalOwed = entry.records.reduce(
                    (sum, record) => sum + record.currentFeesOwed,
                    0,
                  );
                  return (
                    <tr
                      key={entry.key}
                      className="align-top hover:bg-gray-50/70"
                    >
                      <td className="px-4 py-4">
                        {entry.parentName ? (
                          <div className="font-semibold text-gray-900">
                            {entry.parentName}
                          </div>
                        ) : (
                          <span className="inline-flex rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700">
                            Not recorded
                          </span>
                        )}
                        {entry.parentPhone ? (
                          <div className="mt-1 flex items-center gap-1.5 text-sm text-gray-500">
                            <span>{entry.parentPhone}</span>
                            <button
                              type="button"
                              onClick={() => void copyPhone(entry.parentPhone!)}
                              className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                              title="Copy phone number"
                              aria-label={`Copy ${entry.parentPhone}`}
                            >
                              {copiedPhone === entry.parentPhone ? (
                                <Check className="h-3.5 w-3.5 text-green-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <div className="mt-1 text-xs text-gray-400">
                            No phone recorded
                          </div>
                        )}
                      </td>
                      <td className="space-y-2 px-4 py-4">
                        {entry.records.map((record) => (
                          <button
                            key={record.key}
                            type="button"
                            onClick={() =>
                              onNavigate?.(
                                record.type === "student"
                                  ? "students"
                                  : "admissions",
                                record.studentId || undefined,
                              )
                            }
                            className="flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-left hover:border-primary-300 hover:bg-primary-50/40"
                          >
                            <span className="font-semibold text-gray-800">
                              {record.name || "Unnamed record"}
                            </span>
                            <span className="text-xs text-gray-400">
                              {record.studentId || "Applicant"}
                            </span>
                            {record.className && (
                              <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600">
                                {record.className}
                              </span>
                            )}
                            <span
                              className={`rounded px-1.5 py-0.5 text-xs ${record.studentStatus === "Boarding" ? "bg-indigo-100 text-indigo-700" : "bg-sky-100 text-sky-700"}`}
                            >
                              {record.studentStatus}
                            </span>
                          </button>
                        ))}
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-4 font-semibold ${totalOwed > 0 ? "text-red-600" : "text-green-600"}`}
                      >
                        {totalOwed > 0 ? formatCurrency(totalOwed) : "Cleared"}
                      </td>
                      <td className="px-4 py-4">
                        <button
                          type="button"
                          onClick={() => openEdit(entry)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold text-gray-700 hover:border-primary-300 hover:bg-primary-50 hover:text-primary-700"
                        >
                          <Pencil className="h-3.5 w-3.5" /> Edit Contact
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {!loading && (
          <div className="border-t border-gray-100 px-4 py-3 text-xs text-gray-400">
            Showing {visibleEntries.length} of {entries.length} parent/guardian
            records
          </div>
        )}
      </div>

      {editingEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/50 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving)
              setEditingEntry(null);
          }}
        >
          <form
            onSubmit={saveContact}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="mb-5 flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-900">
                  Edit Parent Contact
                </h3>
                <p className="mt-1 text-sm text-gray-500">
                  Update contact information for one linked record.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                disabled={saving}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                aria-label="Close dialog"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {editingEntry.records.length > 1 && (
              <label className="mb-4 block text-sm font-medium text-gray-700">
                Update contact on
                <select
                  value={editingRecordKey}
                  onChange={(event) => selectEditRecord(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 font-normal"
                >
                  {editingEntry.records.map((record) => (
                    <option key={record.key} value={record.key}>
                      {record.name} — {record.studentId || "Applicant"}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="mb-4 block text-sm font-medium text-gray-700">
              Parent / Guardian Name
              <input
                value={parentName}
                onChange={(event) => setParentName(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-normal focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
              />
            </label>
            <label className="mb-4 block text-sm font-medium text-gray-700">
              Parent / Guardian Phone
              <input
                type="tel"
                value={parentPhone}
                onChange={(event) => setParentPhone(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-normal focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100"
              />
            </label>
            {saveError && (
              <p className="mb-4 text-sm text-red-600">{saveError}</p>
            )}
            <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                disabled={saving}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save Contact"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default ParentManagement;

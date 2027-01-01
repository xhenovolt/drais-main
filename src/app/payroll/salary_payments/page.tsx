"use client";

import React, { useState } from 'react';
import useSWR from 'swr';
import { apiErrorMessage } from '@/lib/errorMessage';
import { Plus, Edit, Trash, Loader2 } from 'lucide-react';
import Swal from 'sweetalert2';

const API_SALARY_PAYMENTS = '/api/salary_payments';
const API_STAFF_LIST = '/api/staff/list';
const API_WALLETS = '/api/finance/wallets'; // was '/api/wallets' — that route doesn't exist; this page's wallet dropdown never populated
const fetcher = async (url: string) => {
  const res = await fetch(url);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(apiErrorMessage(body, `Could not load (${res.status}).`));
  return body;
};

type SalaryPayment = {
  id: number;
  staff_id: number;
  wallet_id: string;
  amount: number;
  method: string;
  reference: string;
  staff_name?: string | null;
  wallet_name?: string | null;
};

type Staff = {
  id: number;
  first_name: string;
  last_name: string;
};

type Wallet = {
  id: string;
  name: string;
};

export default function SalaryPaymentsPage() {
  const { data: payments, error, mutate } = useSWR<SalaryPayment[]>(API_SALARY_PAYMENTS, fetcher);
  const { data: staffResponse } = useSWR<{ success: boolean; data: Staff[] }>(API_STAFF_LIST, fetcher);
  const { data: walletsResponse } = useSWR<{ success: boolean; data: Wallet[] }>(API_WALLETS, fetcher);
  const staff = staffResponse?.data || [];
  const wallets = walletsResponse?.data || [];
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<Partial<SalaryPayment>>({
    id: undefined,
    staff_id: undefined,
    wallet_id: '',
    amount: undefined,
    method: '',
    reference: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveError, setSaveError] = useState('');

  const handleSubmit = async () => {
    setIsSubmitting(true);
    const method = form.id ? 'PUT' : 'POST';
    try {
      const res = await fetch(API_SALARY_PAYMENTS, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setSaveError(apiErrorMessage(body, `Could not save (${res.status}).`));
        return;
      }
      setSaveError('');
      mutate();
      setModalOpen(false);
    } catch (error) {
      setSaveError('No answer came back. Check the list before you record it again.');
      mutate();
      console.error('Failed to save salary payment:', error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    const confirm = await Swal.fire({
      title: 'Reverse this payment?',
      text: 'It is removed from the list and the money goes back to the wallet.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Reverse payment',
    });

    if (confirm.isConfirmed) {
      try {
        const res = await fetch(API_SALARY_PAYMENTS, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        });
        if (!res.ok) {
          Swal.fire('Not reversed', apiErrorMessage(await res.json().catch(() => null), `Could not reverse it (${res.status}).`), 'error');
          return;
        }
        mutate();
        Swal.fire('Reversed', 'The payment is removed and the money is back in the wallet.', 'success');
      } catch (error) {
        Swal.fire('Error!', 'The payment was not reversed.', 'error');
      }
    }
  };

  if (error) return <p role="alert" className="p-6 text-sm">{error.message || 'Salary payments could not be loaded.'}</p>;
  if (!payments) return <div className="flex justify-center items-center h-64"><Loader2 className="w-8 h-8 animate-spin" /></div>;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold">Salary Payments</h1>
        <button
          onClick={() => {
            setForm({
              id: undefined,
              staff_id: undefined,
              wallet_id: '',
              amount: undefined,
              method: '',
              reference: '',
            });
            setSaveError('');
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 text-white text-sm font-semibold shadow-lg hover:scale-105 transition-transform"
        >
          <Plus className="w-4 h-4" /> Add Payment
        </button>
      </div>

      <div className="rounded-2xl overflow-hidden border border-blue-200 backdrop-blur bg-gradient-to-br from-white/80 via-blue-50/60 to-pink-50/60 shadow-2xl">
        <table className="w-full text-sm">
          <thead className="text-left bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 text-white">
            <tr>
              <th className="px-4 py-2 font-semibold">Staff</th>
              <th className="px-4 py-2 font-semibold">Wallet</th>
              <th className="px-4 py-2 font-semibold">Amount</th>
              <th className="px-4 py-2 font-semibold">Method</th>
              <th className="px-4 py-2 font-semibold">Reference</th>
              <th className="px-4 py-2 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500">No salary payments yet.</td></tr>}
            {payments.map((payment) => (
              <tr
                key={payment.id}
                className="hover:bg-gradient-to-r hover:from-blue-100 hover:via-pink-100 hover:to-indigo-100 transition-colors"
              >
                <td className="px-4 py-2">{payment.staff_name || `Staff #${payment.staff_id}`}</td>
                <td className="px-4 py-2">{payment.wallet_name || '–'}</td>
                <td className="px-4 py-2">{Number(payment.amount).toLocaleString()}</td>
                <td className="px-4 py-2">{payment.method}</td>
                <td className="px-4 py-2">{payment.reference}</td>
                <td className="px-4 py-2 flex gap-2">
                  <button
                    onClick={() => {
                      setForm(payment);
                      setSaveError('');
            setModalOpen(true);
                    }}
                    className="px-2 py-1 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(payment.id)}
                    className="px-2 py-1 bg-red-500 text-white rounded-lg hover:bg-red-600"
                  >
                    <Trash className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur" onClick={() => setModalOpen(false)}>
          <div
            className="modal-panel bg-white rounded-2xl shadow-2xl p-8 max-w-md w-full relative"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-bold mb-4">{form.id ? 'Edit' : 'Add'} Payment</h2>
            <select
              value={form.staff_id || ''}
              disabled={!!form.id}
              onChange={(e) => setForm({ ...form, staff_id: Number(e.target.value) })}
              className="w-full mb-4 px-4 py-2 border rounded-lg"
            >
              <option value="">Select Staff</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>{s.first_name} {s.last_name}</option>
              ))}
            </select>
            <select
              value={form.wallet_id || ''}
              disabled={!!form.id}
              onChange={(e) => setForm({ ...form, wallet_id: e.target.value })}
              className="w-full mb-4 px-4 py-2 border rounded-lg"
            >
              <option value="">Select Wallet</option>
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <input
              placeholder="Amount"
              inputMode="decimal"
              disabled={!!form.id}
              value={form.amount || ''}
              onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
              className="w-full mb-4 px-4 py-2 border rounded-lg"
            />
            <input
              placeholder="Method"
              value={form.method || ''}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
              className="w-full mb-4 px-4 py-2 border rounded-lg"
            />
            <input
              placeholder="Reference"
              value={form.reference || ''}
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
              className="w-full mb-4 px-4 py-2 border rounded-lg"
            />
            {form.id && <p className="text-xs text-gray-500 mb-3">The person, wallet and amount cannot change after payment. Reverse it and record it again.</p>}
            {saveError && <p role="alert" className="text-sm text-rose-600 mb-3">{saveError}</p>}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 bg-gray-300 dark:bg-gray-600 rounded-lg hover:bg-gray-400 dark:hover:bg-gray-500"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmit}
                disabled={isSubmitting}
                className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 disabled:opacity-50"
              >
                {isSubmitting ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
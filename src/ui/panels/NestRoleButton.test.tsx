import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NestRoleButton } from './CutsLayersPanel';

describe('NestRoleButton', () => {
  it('cycles arrange → obstacle → sheet outline → arrange', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<NestRoleButton role="part" onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /shapes on this layer are arranged/ }));
    expect(onChange).toHaveBeenLastCalledWith('obstacle');

    rerender(<NestRoleButton role="obstacle" onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /No nesting/ }));
    expect(onChange).toHaveBeenLastCalledWith('sheet');

    rerender(<NestRoleButton role="sheet" onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Sheet outline/ }));
    expect(onChange).toHaveBeenLastCalledWith('part');
  });
});
